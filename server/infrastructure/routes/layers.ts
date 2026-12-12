import { HttpError } from "../../models/errors.ts";
import { authIdentityToJson } from "../../models/auth.ts";
import { isLayerName } from "../../models/layers.ts";
import {
  SHARED_LAYERS_NAMESPACE,
  isSharedLayerReadable,
  parseSharedLayerRecord,
  sharedLayerStoreKey,
  sharedLayerWireToJson,
} from "../../models/sharedLayers.ts";
import { NAMESPACE_MARKER, isBareFormalismName, userFormalismName } from "../../../src/domain/formalismNames.ts";
import type { FormalismName } from "../../../src/domain/formalismNames.ts";
import {
  HTTP_STATUS_BAD_REQUEST,
  HTTP_STATUS_NOT_FOUND,
  HTTP_STATUS_OK,
  HTTP_STATUS_UNAUTHORIZED,
  parseListPagination,
  requestPathname,
  sendJson,
} from "../http.ts";
import { logEvent } from "../logger.ts";
import type { CorpusCatalog } from "../corpus.ts";
import type { RouteHandler } from "../router.ts";
import type { RequestAuth } from "../auth/credentials.ts";

// The layer API of issues 23 and 31: read-only at birth, extended
// with the shared store's cross-user reads. GET /api/whoami and the
// two built-in layer routes run behind the credential middleware
// (issue 19) - registered via protect(), so the identity is resolved
// before the handler runs; the undefined branch stays as the same
// truthful 401 the /auth handlers write. The namespaced read of issue
// 31 (GET /api/layers/:owner/:name) serves the shared store under
// the visibility rules of ADR-0107 draft: the owner reads their
// formalisms at any visibility, every other authenticated account
// reads the public ones alone, and a private formalism of another
// account answers 404 - existence is not leaked. The paginated
// shared listing (GET /api/shared-layers) walks the store's layers
// namespace and serves the same visible slice. The served record
// never carries the owner subject: a code account's subject embeds
// its code hash and stays its owner's private data. The layer name
// arrives as the last segment of the pathname the router itself
// matched, so the handler re-reads it from the request instead of
// widening RouteMatch.

/** The path prefix the by-name handler is registered under. */
const LAYER_PATH_PREFIX = "/api/layers/";

/** The two segments the namespaced read path carries: the @owner segment and the name segment. */
interface UserLayerPath {
  readonly owner: string;
  readonly name: string;
}

/**
 * Reads the @owner and name segments of the pathname the parametric
 * router matched (/api/layers/:owner/:name, issue 31).
 */
function userLayerPathFromPathname(pathname: string): UserLayerPath {
  const rest = pathname.slice(LAYER_PATH_PREFIX.length);
  const separatorAt = rest.indexOf("/");
  if (separatorAt <= 0) {
    throw new HttpError({ status: HTTP_STATUS_BAD_REQUEST, code: "invalid-layer-name", message: "the formalism path is /api/layers/@owner/name" });
  }
  return { owner: rest.slice(0, separatorAt), name: rest.slice(separatorAt + 1) };
}

/** Fields of createLayerRoutes. */
export interface CreateLayerRoutesOptions {
  readonly corpus: CorpusCatalog;
}

/** Creates the layer API handlers of issues 23 and 31 over one catalog. */
export function createLayerRoutes(options: CreateLayerRoutesOptions): {
  readonly whoami: RouteHandler;
  readonly list: RouteHandler;
  readonly byName: RouteHandler;
  readonly byUserFormalism: RouteHandler;
  readonly sharedList: RouteHandler;
} {
  const { corpus } = options;
  const whoami: RouteHandler = ({ response, auth }) => {
    if (auth === undefined) {
      sendJson({
        response,
        status: HTTP_STATUS_UNAUTHORIZED,
        payload: { error: { code: "unauthorized", message: "not signed in" } },
      });
      return;
    }
    sendJson({ response, status: HTTP_STATUS_OK, payload: authIdentityToJson(auth.identity) });
  };
  const list: RouteHandler = ({ response }) => {
    const layers = corpus.listLayers();
    logEvent({ level: "DEBUG", event: "layers.listed", fields: { count: layers.length } });
    sendJson({
      response,
      status: HTTP_STATUS_OK,
      payload: { layers: layers.map((layer) => ({ name: layer.name, builtIn: layer.builtIn })) },
    });
  };
  const byName: RouteHandler = ({ request, response }) => {
    const name = requestPathname(request).slice(LAYER_PATH_PREFIX.length);
    if (!isLayerName(name)) {
      throw new HttpError({
        status: HTTP_STATUS_BAD_REQUEST,
        code: "invalid-layer-name",
        message: "the layer name is not a name the language can write",
      });
    }
    const layer = corpus.layerByName(name);
    if (layer === undefined) {
      throw new HttpError({ status: HTTP_STATUS_NOT_FOUND, code: "not-found", message: `no built-in layer named ${name}` });
    }
    logEvent({ level: "DEBUG", event: "layers.served", fields: { name: layer.name, bytes: layer.source.length } });
    sendJson({
      response,
      status: HTTP_STATUS_OK,
      payload: { name: layer.name, builtIn: layer.builtIn, source: layer.source },
    });
  };
  const byUserFormalism: RouteHandler = async ({ request, response, context, auth }) => {
    const path = userLayerPathFromPathname(requestPathname(request));
    if (!path.owner.startsWith(NAMESPACE_MARKER) || !isBareFormalismName(path.owner.slice(NAMESPACE_MARKER.length)) || !isBareFormalismName(path.name)) {
      throw new HttpError({
        status: HTTP_STATUS_BAD_REQUEST,
        code: "invalid-layer-name",
        message: "the formalism name is not a @owner/name the language can write",
      });
    }
    if (auth === undefined) {
      sendJson({
        response,
        status: HTTP_STATUS_UNAUTHORIZED,
        payload: { error: { code: "unauthorized", message: "not signed in" } },
      });
      return;
    }
    const subject = auth.identity.subject;
    const name: FormalismName = userFormalismName({ owner: path.owner.slice(NAMESPACE_MARKER.length), layer: path.name });
    const recordRaw = await context.store.get(sharedLayerStoreKey(name));
    if (recordRaw === undefined) {
      throw new HttpError({ status: HTTP_STATUS_NOT_FOUND, code: "not-found", message: `no formalism named ${name}` });
    }
    const record = parseSharedLayerRecord(recordRaw);
    // The visibility rule of issue 31 (ADR-0107 draft): a private
    // formalism of another account answers 404, not 403 - a refusal
    // would leak that the name exists, and the read API never leaks.
    if (!isSharedLayerReadable({ record, readerSubject: subject })) {
      logEvent({ level: "DEBUG", event: "layers.user_formalism.hidden", fields: { name } });
      throw new HttpError({ status: HTTP_STATUS_NOT_FOUND, code: "not-found", message: `no formalism named ${name}` });
    }
    logEvent({ level: "DEBUG", event: "layers.user_formalism.served", fields: { name, bytes: record.source.length, visibility: record.visibility } });
    sendJson({ response, status: HTTP_STATUS_OK, payload: sharedLayerWireToJson(record) });
  };
  const sharedList: RouteHandler = async ({ request, response, context, auth }) => {
    if (auth === undefined) {
      sendJson({
        response,
        status: HTTP_STATUS_UNAUTHORIZED,
        payload: { error: { code: "unauthorized", message: "not signed in" } },
      });
      return;
    }
    const subject = auth.identity.subject;
    const { limit, offset } = parseListPagination({ request });
    const keys = await context.store.keys(SHARED_LAYERS_NAMESPACE);
    const records = [];
    for (const key of keys) {
      const recordRaw = await context.store.get(key);
      if (recordRaw === undefined) {
        // Unreachable in practice: keys() just listed this key; a
        // vanished record between the listing and the read is a loud
        // failure, never a silent skip.
        throw new Error(`shared layer record vanished mid-listing: ${key}`);
      }
      const record = parseSharedLayerRecord(recordRaw);
      if (isSharedLayerReadable({ record, readerSubject: subject })) {
        records.push(record);
      }
    }
    // The store keys sort by slug; the listing serves the formalism
    // names in their own order, one stable page boundary.
    records.sort((first, second) => (first.name < second.name ? -1 : first.name > second.name ? 1 : 0));
    const page = records.slice(offset, offset + limit);
    logEvent({
      level: "DEBUG",
      event: "layers.shared.listed",
      fields: { count: page.length, total: records.length, limit, offset },
    });
    sendJson({
      response,
      status: HTTP_STATUS_OK,
      payload: {
        layers: page.map((record) => sharedLayerWireToJson(record)),
        total: records.length,
        limit,
        offset,
      },
    });
  };
  return { whoami, list, byName, byUserFormalism, sharedList };
}
