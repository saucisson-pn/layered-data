import { HttpError } from "../../models/errors.ts";
import { authIdentityToJson } from "../../models/auth.ts";
import { isLayerNameText } from "../../models/layers.ts";
import { HTTP_STATUS_BAD_REQUEST, HTTP_STATUS_NOT_FOUND, HTTP_STATUS_OK, HTTP_STATUS_UNAUTHORIZED, requestPathname, sendJson } from "../http.ts";
import { logEvent } from "../logger.ts";
import type { CorpusCatalog } from "../corpus.ts";
import type { RouteHandler } from "../router.ts";

// The layer API of issue 23: read-only at birth. GET /api/whoami and
// the two layer listing routes run behind the credential middleware
// (issue 19) - registered via protect(), so the identity is resolved
// before the handler runs; the undefined branch stays as the same
// truthful 401 the /auth handlers write. There is no write path yet
// (born in issue 29) and no generation endpoint (issue 56): the
// handlers below answer only what the boot-time corpus catalog holds.
// The layer name arrives as the last segment of the pathname the
// router itself matched, so the handler re-reads it from the request
// instead of widening RouteMatch.

/** The path prefix the by-name handler is registered under. */
const LAYER_PATH_PREFIX = "/api/layers/";

/** Fields of createLayerRoutes. */
export interface CreateLayerRoutesOptions {
  readonly corpus: CorpusCatalog;
}

/** Creates the three layer API handlers of issue 23 over one catalog. */
export function createLayerRoutes(options: CreateLayerRoutesOptions): {
  readonly whoami: RouteHandler;
  readonly list: RouteHandler;
  readonly byName: RouteHandler;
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
    if (!isLayerNameText(name)) {
      throw new HttpError({
        status: HTTP_STATUS_BAD_REQUEST,
        code: "invalid-layer-name",
        message: "the layer name is not a name the language can write",
      });
    }
    const layer = corpus.layerByName(name);
    if (layer === undefined) {
      throw new HttpError({ status: HTTP_STATUS_NOT_FOUND, code: "unknown-layer", message: `no built-in layer named ${name}` });
    }
    logEvent({ level: "DEBUG", event: "layers.served", fields: { name: layer.name, bytes: layer.source.length } });
    sendJson({
      response,
      status: HTTP_STATUS_OK,
      payload: { name: layer.name, builtIn: layer.builtIn, source: layer.source },
    });
  };
  return { whoami, list, byName };
}
