import type { RouteHandler } from "../router.ts";
import { HTTP_STATUS_OK, sendJson } from "../httpUtils.ts";

// GET /api/health: liveness plus the kind of store wired in the
// composition root, so a client can tell local-dev from deployed.

/** Handles GET /api/health. */
export const healthRouteHandler: RouteHandler = (_request, response, context) => {
  sendJson({ response, status: HTTP_STATUS_OK, payload: { status: "ok", store: context.store.kind } });
};
