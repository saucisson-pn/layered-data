import type { AuthConfig } from "../../models/settings.ts";
import type { CorpusCatalog } from "../corpus.ts";
import type { CredentialChecker } from "../auth/credentials.ts";
import type { RouteHandler, RouteKey } from "../router.ts";
import { createAuthRoutes } from "./auth.ts";
import type { CreateAuthRoutesOptions } from "./auth.ts";
import { healthRouteHandler } from "./health.ts";
import { listReviewVerdictsHandler, recordReviewVerdictHandler } from "./reviewVerdicts.ts";
import { createAdminRoutes, createUserHandler } from "./users.ts";
import { createWriteRoutes } from "./writes.ts";

// The route table of the app server, built from the resolved config.
// GET /api/health stays public (the deploy canary reads it); every
// other /api/* route and /auth/me + /auth/logout run through the
// credential checker of issue 19 - with AUTH_DISABLED=1 it resolves to
// the development identity, in production it enforces the four
// credentials (the x-access-code header of issue 28 is the fourth).
// /auth/login and /auth/callback stay public by design, and so does
// POST /api/users - the consent account creation of issue 28: the
// self-chosen access code in its body IS the credential being created.
// The verdict endpoints additionally sit behind DAILY_REVIEW_ENABLED
// (issue 08, ADR-0102 draft).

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
/** Route keys of the user surface (issue 28, ADR-0105 draft). */
export const CREATE_USER_ROUTE_KEY: RouteKey = "POST /api/users";
export const LIST_ADMIN_USERS_ROUTE_KEY: RouteKey = "GET /api/admin/users";
export const REVOKE_ADMIN_USER_ROUTE_KEY: RouteKey = "POST /api/admin/users/revoke";
/** Route keys of the write API (issue 29). */
export const PUBLISH_LAYER_ROUTE_KEY: RouteKey = "PUT /api/layers/:name";
export const GESTURE_ROUTE_KEY: RouteKey = "POST /api/editor-sessions/gesture";

/** Fields of buildRouteTable. */
export interface BuildRouteTableOptions {
  readonly dailyReviewEnabled: boolean;
  readonly auth: AuthConfig;
  readonly checker: CredentialChecker;
  readonly authRoutes: Omit<CreateAuthRoutesOptions, "config">;
  /**
   * The boot-time built-in catalog (issue 23's corpus.ts). The write
   * door of issue 29 exists only when the catalog is wired: without
   * the built-in signature the door refuses to judge names at all,
   * so it is not registered. Optional so the harnesses that pin the
   * pre-29 surface keep building the table without a catalog.
   */
  readonly corpus?: CorpusCatalog | undefined;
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
  routes.set(CREATE_USER_ROUTE_KEY, createUserHandler);
  const adminHandlers = createAdminRoutes({ config: auth });
  routes.set(LIST_ADMIN_USERS_ROUTE_KEY, protect(adminHandlers.listUsers, checker));
  routes.set(REVOKE_ADMIN_USER_ROUTE_KEY, protect(adminHandlers.revokeUser, checker));
  if (options.corpus !== undefined) {
    const writeHandlers = createWriteRoutes({ corpus: options.corpus });
    routes.set(PUBLISH_LAYER_ROUTE_KEY, protect(writeHandlers.publish, checker));
    routes.set(GESTURE_ROUTE_KEY, protect(writeHandlers.gesture, checker));
  }
  if (options.dailyReviewEnabled) {
    routes.set(LIST_REVIEW_VERDICTS_ROUTE_KEY, protect(listReviewVerdictsHandler, checker));
    routes.set(RECORD_REVIEW_VERDICTS_ROUTE_KEY, protect(recordReviewVerdictHandler, checker));
  }
  return routes;
}
