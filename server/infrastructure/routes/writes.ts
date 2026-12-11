import type { ServerResponse } from "node:http";
import { HttpError } from "../../models/errors.ts";
import { isLayerName } from "../../models/layers.ts";
import type { LayerName } from "../../models/layers.ts";
import type { RouteHandler } from "../router.ts";
import type { RequestAuth } from "../auth/credentials.ts";
import type { CorpusCatalog } from "../corpus.ts";
import {
  HTTP_STATUS_BAD_REQUEST,
  HTTP_STATUS_CONFLICT,
  HTTP_STATUS_CREATED,
  HTTP_STATUS_FORBIDDEN,
  HTTP_STATUS_OK,
  HTTP_STATUS_UNAUTHORIZED,
  HTTP_STATUS_UNPROCESSABLE,
  MAX_BODY_BYTES,
  readJsonBody,
  requestPathname,
  sendJson,
} from "../http.ts";
import { logEvent } from "../logger.ts";
import { stageLayerAddition } from "../../services/staging.ts";
import type { StagingVerdict } from "../../services/staging.ts";
import { applyGesture, publishLayer } from "../../services/writes.ts";
import { sharedLayerToJson } from "../../models/sharedLayers.ts";
import { editorSessionToJson } from "../../models/editorSessions.ts";
import type { JsonValue } from "../../models/json.ts";

// The write door of issue 29: PUT /api/layers/:name and the session
// gesture endpoint, both behind the credential middleware - the
// identity is resolved before the handler runs, and the anonymous
// caller never passes the checker. The door owns the truthful status
// codes: 400 invalid-layer-name (the wire name the .ld grammar
// cannot write), 401 unauthenticated, 403 on a built-in layer and on
// another account's layer (original ADR-0103 rebuilt), 400 on a
// body that is not one complete layer source block, 201/200 on the
// accepted publish, 422 on a staging refusal, 409 on a stale session
// base. The built-in signature travels explicitly into every
// protocol call (staging, act), so the refusal cannot be forgotten
// by a caller; the door itself also refuses the built-in name before
// any body is read. Neither the account's subject nor any drafted
// source is logged beyond the layer's name.

/** The path prefix the publish handler is registered under. */
const LAYER_PATH_PREFIX = "/api/layers/";

/** A built-in refusal verdict (the signature refusals, not the diagnostics). */
type BuiltInVerdict = Extract<StagingVerdict, { readonly code: "built-in-occupied" | "built-in-edited" }>;

/** Narrows a verdict to the built-in refusal pair. */
function isBuiltInVerdict(verdict: StagingVerdict): verdict is BuiltInVerdict {
  return verdict.code === "built-in-occupied" || verdict.code === "built-in-edited";
}

/** Fields of createWriteRoutes. */
export interface CreateWriteRoutesOptions {
  /** The boot-time built-in catalog: the door's 403s and the protocol's signature. */
  readonly corpus: CorpusCatalog;
}

/** The write route handlers of issue 29. */
export interface WriteRoutes {
  readonly publish: RouteHandler;
  readonly gesture: RouteHandler;
}

/** Reads the layer name from the pathname the parametric router matched. */
function layerNameFromPath(pathname: string): string {
  return pathname.slice(LAYER_PATH_PREFIX.length);
}

/** Returns the built-in signature of the catalog: the names the protocols refuse to touch. */
function builtinLayerNames(corpus: CorpusCatalog): readonly LayerName[] {
  return corpus.listLayers().map((layer) => layer.name);
}

/** Serializes staging verdicts to their wire shape, beside the typed error object. */
function stagingVerdictsToJson(verdicts: readonly StagingVerdict[]): JsonValue {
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

/** Creates the write route handlers of issue 29 over one catalog. */
export function createWriteRoutes(options: CreateWriteRoutesOptions): WriteRoutes {
  const { corpus } = options;
  const logger = (level: "DEBUG", event: string, fields: Record<string, unknown>) => logEvent({ level, event, fields });
  const readonlyLayerNames = builtinLayerNames(corpus);
  const publish: RouteHandler = async ({ request, response, context, auth }) => {
    logEvent({ level: "DEBUG", event: "layers.publish.enter", fields: { method: request.method } });
    const name = layerNameFromPath(requestPathname(request));
    if (!isLayerName(name)) {
      throw new HttpError({
        status: HTTP_STATUS_BAD_REQUEST,
        code: "invalid-layer-name",
        message: "the layer name is not a name the language can write",
      });
    }
    const subject = requireSubject(auth);
    // The built-in refusal at the door, before any body is read.
    if (corpus.layerByName(name) !== undefined) {
      throw new HttpError({
        status: HTTP_STATUS_FORBIDDEN,
        code: "forbidden",
        message: `the layer ${name} is built-in and read-only`,
      });
    }
    const source = parseSourceBody(await readJsonBody({ request, limitBytes: MAX_BODY_BYTES }));
    const staging = stageLayerAddition({ source, readonlyLayerNames });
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
    // The unit of writing: the source must write exactly the named layer.
    const claimedName = staging.claimedNames[0];
    if (staging.claimedNames.length !== 1 || claimedName !== name) {
      throw new HttpError({
        status: HTTP_STATUS_BAD_REQUEST,
        code: "invalid-layer-source",
        message: `the source must write exactly the layer ${name}`,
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
      // the built-in refusal again, with the verdicts on the wire.
      sendStagingRefusal({ response, verdicts: outcome.verdicts });
      return;
    }
    if (outcome.outcome === "owned-by-another") {
      throw new HttpError({
        status: HTTP_STATUS_FORBIDDEN,
        code: "forbidden",
        message: `the layer ${name} is owned by another account`,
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
    const staging = stageLayerAddition({ source: body.source, readonlyLayerNames });
    if (!staging.ok) {
      sendStagingRefusal({ response, verdicts: staging.verdicts });
      return;
    }
    // The unit of writing: one complete layer block per gesture.
    const claimedName = staging.claimedNames[0];
    if (claimedName === undefined || staging.claimedNames.length !== 1) {
      throw new HttpError({
        status: HTTP_STATUS_BAD_REQUEST,
        code: "invalid-gesture",
        message: "the gesture source must write exactly one layer",
      });
    }
    if (!isLayerName(claimedName)) {
      throw new HttpError({
        status: HTTP_STATUS_BAD_REQUEST,
        code: "invalid-layer-name",
        message: "the layer name is not a name the language can write",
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
  return { publish, gesture };
}
