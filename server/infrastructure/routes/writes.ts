import type { ServerResponse } from "node:http";
import { HttpError } from "../../models/errors.ts";
import { isBareFormalismName, isUserFormalismName, userFormalismName, NAMESPACE_MARKER } from "../../../src/domain/formalismNames.ts";
import type { FormalismName } from "../../../src/domain/formalismNames.ts";
import { subjectNamespace } from "../../models/users.ts";
import { asLayerName } from "../../../src/domain/identifiers.ts";
import type { LayerName } from "../../../src/domain/identifiers.ts";
import type { RouteHandler } from "../router.ts";
import type { RequestAuth } from "../auth/credentials.ts";
import type { CorpusCatalog } from "../corpus.ts";
import {
  HTTP_STATUS_BAD_REQUEST,
  HTTP_STATUS_CONFLICT,
  HTTP_STATUS_CREATED,
  HTTP_STATUS_FORBIDDEN,
  HTTP_STATUS_NOT_FOUND,
  HTTP_STATUS_OK,
  HTTP_STATUS_UNAUTHORIZED,
  HTTP_STATUS_UNPROCESSABLE,
  MAX_BODY_BYTES,
  readJsonBody,
  requestPathname,
  sendJson,
} from "../http.ts";
import { logEvent } from "../logger.ts";
import { asOwnerNamespace, stageLayerAddition } from "../../services/staging.ts";
import type { StagingVerdict } from "../../services/staging.ts";
import { applyGesture, publishLayer, setLayerVisibility } from "../../services/writes.ts";
import { forkFormalism, freezeFormalism, frozenFormalismNamesOf } from "../../services/freeze.ts";
import { formalismVersionToJson } from "../../models/formalismVersions.ts";
import type { FormalismVisibility } from "../../models/sharedLayers.ts";
import { sharedLayerToJson } from "../../models/sharedLayers.ts";
import { editorSessionToJson } from "../../models/editorSessions.ts";
import type { JsonValue } from "../../models/json.ts";

// The write door of issues 29, 30 and 31: PUT /api/layers/:owner/:name
// (the formalism publish, @owner/name on the wire), the session
// gesture endpoint and the visibility act, all behind the credential
// middleware - the identity is resolved before the handler runs, and
// the anonymous caller never passes the checker. The door owns the
// truthful status codes: 400 invalid-layer-name (a segment the .ld
// grammar cannot write), 401 unauthenticated, 403 on another
// account's namespace (the owner segment is the authenticated
// subject's own namespace, ADR-0106), 400 on a body that is not one
// complete formalism source block or not exactly the named
// formalism, 201/200 on the accepted publish, 422 on a staging
// refusal, 409 on a stale session base; the visibility act of issue
// 31 (ADR-0107 draft) answers 400 invalid-visibility on a malformed
// body, 404 on an unclaimed name inside the caller's own namespace,
// and 200 with the moved record. A bare name (the kernel's own
// space) is not writable at all: the router answers its truth (a 405
// with the read verb), and the staging refuses any bare claim from a
// source with the dedicated namespace-refused verdict. The built-in
// signature travels explicitly into every protocol call (staging,
// act), so the refusal cannot be forgotten by a caller. Neither the
// account's subject nor any drafted source is logged beyond the
// formalism's name.

/** The path prefix the publish handler is registered under. */
const LAYER_PATH_PREFIX = "/api/layers/";

/** The trailing segment of the visibility act's path (issue 31). */
const VISIBILITY_PATH_SEGMENT = "visibility";

/** The trailing segment of the freeze act's path (issue 36). */
const FREEZE_PATH_SEGMENT = "freeze";

/** The trailing segment of the fork act's path (issue 36). */
const FORK_PATH_SEGMENT = "fork";

/** The two segments the publish path carries: the @owner segment and the name segment. */
interface PublishPath {
  readonly owner: string;
  readonly name: string;
}

/**
 * Reads the @owner and name segments of the pathname the parametric
 * router matched (/api/layers/:owner/:name).
 */
function publishPathFromPathname(pathname: string): PublishPath {
  const rest = pathname.slice(LAYER_PATH_PREFIX.length);
  const separatorAt = rest.indexOf("/");
  if (separatorAt <= 0) {
    throw new HttpError({ status: HTTP_STATUS_BAD_REQUEST, code: "invalid-layer-name", message: "the publish path is /api/layers/@owner/name" });
  }
  return { owner: rest.slice(0, separatorAt), name: rest.slice(separatorAt + 1) };
}

/**
 * Reads the @owner and name segments of an act's path
 * (/api/layers/:owner/:name/<segment>): the same two segments as the
 * publish door, behind the act's own trailing segment.
 */
function layerActPathFromPathname(options: { readonly pathname: string; readonly segment: string }): PublishPath {
  const { pathname, segment } = options;
  const rest = pathname.slice(LAYER_PATH_PREFIX.length);
  const separatorAt = rest.indexOf("/");
  const trailingAt = rest.lastIndexOf("/");
  if (separatorAt <= 0 || trailingAt === separatorAt || rest.slice(trailingAt + 1) !== segment) {
    throw new HttpError({ status: HTTP_STATUS_BAD_REQUEST, code: "invalid-layer-name", message: `the act path is /api/layers/@owner/name/${segment}` });
  }
  return { owner: rest.slice(0, separatorAt), name: rest.slice(separatorAt + 1, trailingAt) };
}

/**
 * Reads the @owner and name segments of the visibility act's path
 * (/api/layers/:owner/:name/visibility, issue 31): the same two
 * segments as the publish door, behind the act's own trailing
 * segment.
 */
function visibilityPathFromPathname(pathname: string): PublishPath {
  return layerActPathFromPathname({ pathname, segment: VISIBILITY_PATH_SEGMENT });
}

/** A built-in refusal verdict (the signature refusals, not the diagnostics). */
type BuiltInVerdict = Extract<StagingVerdict, { readonly code: "built-in-occupied" | "built-in-edited" }>;

/** Narrows a verdict to the built-in refusal pair. */
function isBuiltInVerdict(verdict: StagingVerdict): verdict is BuiltInVerdict {
  return verdict.code === "built-in-occupied" || verdict.code === "built-in-edited";
}

/** Fields of createWriteRoutes. */
export interface CreateWriteRoutesOptions {
  /** The boot-time built-in catalog: the protocol's signature. */
  readonly corpus: CorpusCatalog;
}

/** The write route handlers of issues 29, 30, 31 and 36. */
export interface WriteRoutes {
  readonly publish: RouteHandler;
  readonly gesture: RouteHandler;
  readonly visibility: RouteHandler;
  readonly freeze: RouteHandler;
  readonly fork: RouteHandler;
}

/** Returns the built-in signature of the catalog: the names the protocols refuse to touch. */
function builtinLayerNames(corpus: CorpusCatalog): readonly LayerName[] {
  // Justification: the corpus serves built-in names only, so each catalog entry brands as a LayerName here.
  return corpus.listLayers().map((layer) => asLayerName(layer.name));
}

/** Serializes staging verdicts to their wire shape, beside the typed error object. */
export function stagingVerdictsToJson(verdicts: readonly StagingVerdict[]): JsonValue {
  return verdicts.map((verdict): JsonValue => {
    if (verdict.code === "source-diagnostic") {
      // Justification: the code and parameters of a kernel fact are
      // strings and numbers by construction (messages.ts), so the
      // literal below is a JSON value.
      const diagnostic: JsonValue =
        verdict.diagnostic.parameters === undefined
          ? { code: verdict.diagnostic.code }
          : { code: verdict.diagnostic.code, parameters: verdict.diagnostic.parameters };
      return { code: verdict.code, diagnostic };
    }
    if (verdict.code === "namespace-refused") {
      return { code: verdict.code, layer: verdict.layer, owner: verdict.owner };
    }
    if (verdict.code === "version-conflict") {
      return { code: verdict.code, formalism: verdict.formalism, majors: [...verdict.majors], paths: verdict.paths.map((path) => [...path]) };
    }
    if (verdict.code === "major-cycle") {
      return { code: verdict.code, path: [...verdict.path] };
    }
    if (verdict.code === "drift") {
      return {
        code: verdict.code,
        assembly: verdict.assembly,
        dependency: verdict.dependency,
        previous_fingerprint: verdict.previousFingerprint,
        current_fingerprint: verdict.currentFingerprint,
      };
    }
    return { code: verdict.code, layer: verdict.layer };
  });
}

/** Throws the 401 of an unresolved identity (defense: protect() resolves or throws first). */
function requireSubject(auth: RequestAuth | undefined): string {
  const subject = auth?.identity.subject;
  if (subject === undefined) {
    throw new HttpError({ status: HTTP_STATUS_UNAUTHORIZED, code: "unauthorized", message: "not signed in" });
  }
  return subject;
}

/**
 * Shape-validates the publish body: a JSON object with one non-empty
 * source string. Any violation throws the 400 invalid-layer-source.
 */
function parseSourceBody(payload: unknown): string {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    throw new HttpError({ status: HTTP_STATUS_BAD_REQUEST, code: "invalid-layer-source", message: "the body must be a JSON object with one source string" });
  }
  // Justification: the typeof/null/array checks above narrow to a record.
  const record = payload as Record<string, unknown>;
  const source = record["source"];
  if (typeof source !== "string" || source.trim() === "") {
    throw new HttpError({ status: HTTP_STATUS_BAD_REQUEST, code: "invalid-layer-source", message: "source must be a non-empty string" });
  }
  return source;
}

/** Fields of the validated gesture body. */
interface GestureBody {
  readonly source: string;
  readonly baseVersion: number;
}

/**
 * Shape-validates the gesture body: a JSON object with one non-empty
 * source string and a non-negative integer base_version. Any
 * violation throws the 400 invalid-gesture.
 */
function parseGestureBody(payload: unknown): GestureBody {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    throw new HttpError({ status: HTTP_STATUS_BAD_REQUEST, code: "invalid-gesture", message: "the body must be a JSON object with source and base_version" });
  }
  // Justification: the typeof/null/array checks above narrow to a record.
  const record = payload as Record<string, unknown>;
  const source = record["source"];
  if (typeof source !== "string" || source.trim() === "") {
    throw new HttpError({ status: HTTP_STATUS_BAD_REQUEST, code: "invalid-gesture", message: "source must be a non-empty string" });
  }
  const baseVersion = record["base_version"];
  if (typeof baseVersion !== "number" || !Number.isSafeInteger(baseVersion) || baseVersion < 0) {
    throw new HttpError({ status: HTTP_STATUS_BAD_REQUEST, code: "invalid-gesture", message: "base_version must be a non-negative integer" });
  }
  return { source, baseVersion };
}

/**
 * Shape-validates the visibility body of issue 31: a JSON object with
 * one visibility of the closed set. Any violation throws the 400
 * invalid-visibility.
 */
function parseVisibilityBody(payload: unknown): FormalismVisibility {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    throw new HttpError({ status: HTTP_STATUS_BAD_REQUEST, code: "invalid-visibility", message: "the body must be a JSON object with one visibility" });
  }
  // Justification: the typeof/null/array checks above narrow to a record.
  const record = payload as Record<string, unknown>;
  const visibility = record["visibility"];
  if (visibility !== "private" && visibility !== "public") {
    throw new HttpError({ status: HTTP_STATUS_BAD_REQUEST, code: "invalid-visibility", message: "visibility must be private or public" });
  }
  return visibility;
}

/** Sends the 422 of a staging refusal, the verdicts beside the typed error. */
function sendStagingRefusal(options: { readonly response: ServerResponse; readonly verdicts: readonly StagingVerdict[] }): void {
  sendJson({
    response: options.response,
    status: HTTP_STATUS_UNPROCESSABLE,
    payload: {
      error: { code: "staging-refused", message: "the staged source was refused by the protocol" },
      verdicts: stagingVerdictsToJson(options.verdicts),
    },
  });
}

/** Creates the write route handlers of issues 29 and 30 over one catalog. */
export function createWriteRoutes(options: CreateWriteRoutesOptions): WriteRoutes {
  const { corpus } = options;
  const logger = (level: "DEBUG", event: string, fields: Record<string, unknown>) => logEvent({ level, event, fields });
  const readonlyLayerNames = builtinLayerNames(corpus);
  const publish: RouteHandler = async ({ request, response, context, auth }) => {
    logEvent({ level: "DEBUG", event: "layers.publish.enter", fields: { method: request.method } });
    const path = publishPathFromPathname(requestPathname(request));
    if (!path.owner.startsWith(NAMESPACE_MARKER) || !isBareFormalismName(path.owner.slice(NAMESPACE_MARKER.length)) || !isBareFormalismName(path.name)) {
      throw new HttpError({
        status: HTTP_STATUS_BAD_REQUEST,
        code: "invalid-layer-name",
        message: "the formalism name is not a @owner/name the language can write",
      });
    }
    const subject = requireSubject(auth);
    // The owner segment is the authenticated subject's own namespace:
    // nobody publishes inside another account's namespace (ADR-0106).
    if (path.owner !== NAMESPACE_MARKER + subjectNamespace(subject)) {
      throw new HttpError({
        status: HTTP_STATUS_FORBIDDEN,
        code: "forbidden",
        message: "the owner segment is not your namespace",
      });
    }
    const name: FormalismName = userFormalismName({ owner: path.owner.slice(NAMESPACE_MARKER.length), layer: path.name });
    const source = parseSourceBody(await readJsonBody({ request, limitBytes: MAX_BODY_BYTES }));
    // The frozen signature travels into the door's own staging too
    // (issue 36): the refusal cannot be forgotten by a caller.
    const frozenFormalismNames = await frozenFormalismNamesOf({ store: context.store });
    const staging = stageLayerAddition({ source, ownerNamespace: asOwnerNamespace(subjectNamespace(subject)), readonlyLayerNames, frozenFormalismNames, logger });
    if (!staging.ok) {
      const builtIn = staging.verdicts.find(isBuiltInVerdict);
      if (builtIn !== undefined) {
        throw new HttpError({
          status: HTTP_STATUS_FORBIDDEN,
          code: "forbidden",
          message: `the source claims the built-in layer ${builtIn.layer}`,
        });
      }
      sendStagingRefusal({ response, verdicts: staging.verdicts });
      return;
    }
    // The unit of writing: the source must write exactly the named formalism.
    const claimedName = staging.claimedNames[0];
    if (staging.claimedNames.length !== 1 || claimedName !== name) {
      throw new HttpError({
        status: HTTP_STATUS_BAD_REQUEST,
        code: "invalid-layer-source",
        message: `the source must write exactly the formalism ${name}`,
      });
    }
    const outcome = await publishLayer({
      logger,
      store: context.store,
      name,
      source,
      ownerSubject: subject,
      now: new Date().toISOString(),
      readonlyLayerNames,
    });
    if (outcome.outcome === "refused") {
      // Defense in depth: the act refused what the door accepted -
      // the refusals again, with the verdicts on the wire.
      sendStagingRefusal({ response, verdicts: outcome.verdicts });
      return;
    }
    if (outcome.outcome === "owned-by-another") {
      throw new HttpError({
        status: HTTP_STATUS_FORBIDDEN,
        code: "forbidden",
        message: `the formalism ${name} is owned by another account`,
      });
    }
    // The account subject of an access-code account embeds the code hash - never logged.
    logEvent({
      level: "INFO",
      event: "layers.published",
      fields: { name, created: outcome.created },
    });
    sendJson({
      response,
      status: outcome.created ? HTTP_STATUS_CREATED : HTTP_STATUS_OK,
      payload: sharedLayerToJson(outcome.record),
    });
  };
  const gesture: RouteHandler = async ({ request, response, context, auth }) => {
    logEvent({ level: "DEBUG", event: "editor.gesture.enter", fields: { method: request.method } });
    const subject = requireSubject(auth);
    const body = parseGestureBody(await readJsonBody({ request, limitBytes: MAX_BODY_BYTES }));
    // The frozen signature travels into the door's own staging too
    // (issue 36): a gesture aimed at a frozen formalism's name is
    // refused here first, by the act again.
    const frozenFormalismNames = await frozenFormalismNamesOf({ store: context.store });
    const staging = stageLayerAddition({ source: body.source, ownerNamespace: asOwnerNamespace(subjectNamespace(subject)), readonlyLayerNames, frozenFormalismNames, logger });
    if (!staging.ok) {
      sendStagingRefusal({ response, verdicts: staging.verdicts });
      return;
    }
    // The unit of writing: one complete formalism block per gesture,
    // claimed under the caller's own namespace.
    const claimedName = staging.claimedNames[0];
    if (claimedName === undefined || staging.claimedNames.length !== 1) {
      throw new HttpError({
        status: HTTP_STATUS_BAD_REQUEST,
        code: "invalid-gesture",
        message: "the gesture source must write exactly one formalism",
      });
    }
    if (!isUserFormalismName(claimedName)) {
      throw new HttpError({
        status: HTTP_STATUS_BAD_REQUEST,
        code: "invalid-layer-name",
        message: "the formalism name is not a @owner/name the language can write",
      });
    }
    const outcome = await applyGesture({
      logger,
      store: context.store,
      subject,
      name: claimedName,
      source: body.source,
      baseVersion: body.baseVersion,
      now: new Date().toISOString(),
      readonlyLayerNames,
    });
    if (outcome.outcome === "refused") {
      // Defense in depth: the act refused what the door accepted.
      sendStagingRefusal({ response, verdicts: outcome.verdicts });
      return;
    }
    if (outcome.outcome === "conflict") {
      sendJson({
        response,
        status: HTTP_STATUS_CONFLICT,
        payload: {
          error: { code: "session-version-conflict", message: "the base_version is stale; the session snapshot travels with this answer" },
          session: editorSessionToJson(outcome.record),
        },
      });
      return;
    }
    logEvent({
      level: "INFO",
      event: "editor.session.gestured",
      fields: { name: claimedName, version: outcome.record.version },
    });
    sendJson({ response, status: HTTP_STATUS_OK, payload: editorSessionToJson(outcome.record) });
  };
  const visibility: RouteHandler = async ({ request, response, context, auth }) => {
    logEvent({ level: "DEBUG", event: "layers.visibility.enter", fields: { method: request.method } });
    const path = visibilityPathFromPathname(requestPathname(request));
    if (!path.owner.startsWith(NAMESPACE_MARKER) || !isBareFormalismName(path.owner.slice(NAMESPACE_MARKER.length)) || !isBareFormalismName(path.name)) {
      throw new HttpError({
        status: HTTP_STATUS_BAD_REQUEST,
        code: "invalid-layer-name",
        message: "the formalism name is not a @owner/name the language can write",
      });
    }
    const subject = requireSubject(auth);
    // The owner segment is the authenticated subject's own namespace:
    // visibility is part of ownership, nobody shares inside another
    // account's namespace (ADR-0106, ADR-0107 draft).
    if (path.owner !== NAMESPACE_MARKER + subjectNamespace(subject)) {
      throw new HttpError({
        status: HTTP_STATUS_FORBIDDEN,
        code: "forbidden",
        message: "the owner segment is not your namespace",
      });
    }
    const name: FormalismName = userFormalismName({ owner: path.owner.slice(NAMESPACE_MARKER.length), layer: path.name });
    const askedVisibility = parseVisibilityBody(await readJsonBody({ request, limitBytes: MAX_BODY_BYTES }));
    const outcome = await setLayerVisibility({
      logger,
      store: context.store,
      name,
      visibility: askedVisibility,
      ownerSubject: subject,
      now: new Date().toISOString(),
      readonlyLayerNames,
    });
    if (outcome.outcome === "unclaimed") {
      throw new HttpError({
        status: HTTP_STATUS_NOT_FOUND,
        code: "not-found",
        message: `no formalism named ${name} in your namespace`,
      });
    }
    if (outcome.outcome === "owned-by-another") {
      // Defense in depth: the door's namespace check already refused
      // any foreign segment, so this branch is unreachable through
      // the wire and stays truthful for a future caller.
      throw new HttpError({
        status: HTTP_STATUS_FORBIDDEN,
        code: "forbidden",
        message: `the formalism ${name} is owned by another account`,
      });
    }
    // The account subject of an access-code account embeds the code hash - never logged.
    logEvent({
      level: "INFO",
      event: "layers.visibility.moved",
      fields: { name, visibility: askedVisibility },
    });
    sendJson({ response, status: HTTP_STATUS_OK, payload: sharedLayerToJson(outcome.record) });
  };
  const freeze: RouteHandler = async ({ request, response, context, auth }) => {
    logEvent({ level: "DEBUG", event: "layers.freeze.enter", fields: { method: request.method } });
    const path = layerActPathFromPathname({ pathname: requestPathname(request), segment: FREEZE_PATH_SEGMENT });
    if (!path.owner.startsWith(NAMESPACE_MARKER) || !isBareFormalismName(path.owner.slice(NAMESPACE_MARKER.length)) || !isBareFormalismName(path.name)) {
      throw new HttpError({
        status: HTTP_STATUS_BAD_REQUEST,
        code: "invalid-layer-name",
        message: "the formalism name is not a @owner/name the language can write",
      });
    }
    const subject = requireSubject(auth);
    // The owner segment is the authenticated subject's own namespace:
    // freezing is part of ownership, nobody freezes inside another
    // account's namespace (ADR-0106, issue 36).
    if (path.owner !== NAMESPACE_MARKER + subjectNamespace(subject)) {
      throw new HttpError({
        status: HTTP_STATUS_FORBIDDEN,
        code: "forbidden",
        message: "the owner segment is not your namespace",
      });
    }
    const name: FormalismName = userFormalismName({ owner: path.owner.slice(NAMESPACE_MARKER.length), layer: path.name });
    const outcome = await freezeFormalism({
      store: context.store,
      name,
      ownerSubject: subject,
      now: new Date().toISOString(),
      readonlyLayerNames,
      // Justification: the catalog serves built-in layers only; the mapping restates the catalog entry as the assembly's inline source.
      builtinLayerSources: corpus.listLayers().map((layer) => ({ name: asLayerName(layer.name), source: layer.source })),
      logger,
    });
    if (outcome.outcome === "unclaimed") {
      throw new HttpError({
        status: HTTP_STATUS_NOT_FOUND,
        code: "not-found",
        message: `no formalism named ${name} in your namespace`,
      });
    }
    if (outcome.outcome === "owned-by-another") {
      // Defense in depth: the door's namespace check already refused
      // any foreign segment, so this branch is unreachable through
      // the wire and stays truthful for a future caller.
      throw new HttpError({
        status: HTTP_STATUS_FORBIDDEN,
        code: "forbidden",
        message: `the formalism ${name} is owned by another account`,
      });
    }
    if (outcome.outcome === "refused") {
      // The protocol's verdicts travel beside the typed error,
      // exactly like the publish door's refusals - the freeze never
      // answers a bare status without its reasons (original #156).
      sendStagingRefusal({ response, verdicts: outcome.verdicts });
      return;
    }
    logEvent({
      level: "INFO",
      event: "layers.frozen",
      fields: { name, semver: outcome.version.semver },
    });
    sendJson({ response, status: HTTP_STATUS_OK, payload: formalismVersionToJson(outcome.version) });
  };
  const fork: RouteHandler = async ({ request, response, context, auth }) => {
    logEvent({ level: "DEBUG", event: "layers.fork.enter", fields: { method: request.method } });
    const path = layerActPathFromPathname({ pathname: requestPathname(request), segment: FORK_PATH_SEGMENT });
    if (!path.owner.startsWith(NAMESPACE_MARKER) || !isBareFormalismName(path.owner.slice(NAMESPACE_MARKER.length)) || !isBareFormalismName(path.name)) {
      throw new HttpError({
        status: HTTP_STATUS_BAD_REQUEST,
        code: "invalid-layer-name",
        message: "the formalism name is not a @owner/name the language can write",
      });
    }
    const subject = requireSubject(auth);
    // The owner segment is the authenticated subject's own namespace:
    // forking is part of ownership (ADR-0106, issue 36).
    if (path.owner !== NAMESPACE_MARKER + subjectNamespace(subject)) {
      throw new HttpError({
        status: HTTP_STATUS_FORBIDDEN,
        code: "forbidden",
        message: "the owner segment is not your namespace",
      });
    }
    const name: FormalismName = userFormalismName({ owner: path.owner.slice(NAMESPACE_MARKER.length), layer: path.name });
    const outcome = await forkFormalism({
      store: context.store,
      name,
      ownerSubject: subject,
      now: new Date().toISOString(),
      readonlyLayerNames,
      logger,
    });
    if (outcome.outcome === "unclaimed") {
      throw new HttpError({
        status: HTTP_STATUS_NOT_FOUND,
        code: "not-found",
        message: `no formalism named ${name} in your namespace`,
      });
    }
    if (outcome.outcome === "owned-by-another") {
      // Defense in depth: the door's namespace check already refused
      // any foreign segment, so this branch is unreachable through
      // the wire and stays truthful for a future caller.
      throw new HttpError({
        status: HTTP_STATUS_FORBIDDEN,
        code: "forbidden",
        message: `the formalism ${name} is owned by another account`,
      });
    }
    if (outcome.outcome === "not-frozen") {
      // A draft is already the working copy of its next version -
      // nothing to fork, the conflict names the record's state.
      throw new HttpError({
        status: HTTP_STATUS_CONFLICT,
        code: "formalism-not-frozen",
        message: `the formalism ${name} is not frozen; a draft is already the working copy`,
      });
    }
    logEvent({
      level: "INFO",
      event: "layers.forked",
      fields: { name },
    });
    sendJson({ response, status: HTTP_STATUS_OK, payload: sharedLayerToJson(outcome.record) });
  };
  return { publish, gesture, visibility, freeze, fork };
}
