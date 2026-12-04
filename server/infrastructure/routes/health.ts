import type { RouteHandler } from "../../services/router.ts";
import { sendJson } from "../httpUtils.ts";

// GET /api/health: liveness plus the kind of store wired in the
// composition root, so a client can tell local-dev from deployed.
export const healthRouteHandler: RouteHandler = (_request, response, context) => {
  sendJson(response, 200, { status: "ok", store: context.store.kind });
};
