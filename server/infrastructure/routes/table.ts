import type { AuthConfig } from "../../models/settings.ts";
import type { CorpusCatalog } from "../corpus.ts";
import type { CredentialChecker } from "../auth/credentials.ts";
import type { RouteHandler, RouteKey } from "../router.ts";
import { createAuthRoutes } from "./auth.ts";
import type { CreateAuthRoutesOptions } from "./auth.ts";
import { healthRouteHandler } from "./health.ts";
import { createLayerRoutes } from "./layers.ts";
import { listReviewVerdictsHandler, recordReviewVerdictHandler } from "./reviewVerdicts.ts";

// The route table of the app server, built from the resolved config.
// GET /api/health stays public (the deploy canary reads it); every
// other /api/* route and /auth/me + /auth/logout run through the
// credential checker of issue 19 - with AUTH_DISABLED=1 it resolves to
// the development identity, in production it enforces the three
// credentials. /auth/login and /auth/callback stay public by design.
// The layer API of issue 23 (whoami, the layer listing, one layer by
// its name) is registered the same way: read-only at birth, served
// from the boot-time corpus catalog. The verdict endpoints
// additionally sit behind DAILY_REVIEW_ENABLED (issue 08, ADR-0102
// draft).

/** Route key of the liveness endpoint. */
export const HEALTH_ROUTE_KEY: RouteKey = "GET /api/health";
/** Route key of the verdict listing endpoint. */
export const LIST_REVIEW_VERDICTS_ROUTE_KEY: RouteKey = "GET /api/review-verdicts";
/** Route key of the verdict recording endpoint. */
export const RECORD_REVIEW_VERDICTS_ROUTE_KEY: RouteKey = "POST /api/review-verdicts";
/** Route keys of the auth endpoints. */
export const LOGIN_ROUTE_KEY: RouteKey = "GET /auth/login";
export const CALLBACK_ROUTE_KEY: RouteKey = "GET /auth/callback";
export const ME_ROUTE_KEY: RouteKey = "GET /auth/me";
export const LOGOUT_ROUTE_KEY: RouteKey = "GET /auth/logout";
/** Route keys of the layer API (issue 23). */
export const WHOAMI_ROUTE_KEY: RouteKey = "GET /api/whoami";
export const LIST_LAYERS_ROUTE_KEY: RouteKey = "GET /api/layers";
export const LAYER_ROUTE_KEY: RouteKey = "GET /api/layers/:name";

/** Fields of buildRouteTable. */
export interface BuildRouteTableOptions {
  readonly dailyReviewEnabled: boolean;
  readonly auth: AuthConfig;
  readonly checker: CredentialChecker;
  readonly authRoutes: Omit<CreateAuthRoutesOptions, "config">;
  readonly corpus: CorpusCatalog;
}

/** Wraps a handler with the credential check, attaching the identity to the call. */
function protect(handler: RouteHandler, checker: CredentialChecker): RouteHandler {
  return async (call) => {
    const auth = await checker.check(call.request);
    return handler({ ...call, auth });
  };
}

/** Builds the route table for the given configuration. */
export function buildRouteTable(options: BuildRouteTableOptions): Map<RouteKey, RouteHandler> {
  const { auth, checker } = options;
  const routes = new Map<RouteKey, RouteHandler>([[HEALTH_ROUTE_KEY, healthRouteHandler]]);
  const authHandlers = createAuthRoutes({ ...options.authRoutes, config: auth });
  routes.set(LOGIN_ROUTE_KEY, authHandlers.login);
  routes.set(CALLBACK_ROUTE_KEY, authHandlers.callback);
  routes.set(ME_ROUTE_KEY, protect(authHandlers.me, checker));
  routes.set(LOGOUT_ROUTE_KEY, protect(authHandlers.logout, checker));
  const layerRoutes = createLayerRoutes({ corpus: options.corpus });
  routes.set(WHOAMI_ROUTE_KEY, protect(layerRoutes.whoami, checker));
  routes.set(LIST_LAYERS_ROUTE_KEY, protect(layerRoutes.list, checker));
  routes.set(LAYER_ROUTE_KEY, protect(layerRoutes.byName, checker));
  if (options.dailyReviewEnabled) {
    routes.set(LIST_REVIEW_VERDICTS_ROUTE_KEY, protect(listReviewVerdictsHandler, checker));
    routes.set(RECORD_REVIEW_VERDICTS_ROUTE_KEY, protect(recordReviewVerdictHandler, checker));
  }
  return routes;
}
