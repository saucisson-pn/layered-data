import type { AuthConfig } from "../../models/settings.ts";
import type { CorpusCatalog } from "../corpus.ts";
import { HttpError } from "../../models/errors.ts";
import type { CredentialChecker } from "../auth/credentials.ts";
import { HTTP_STATUS_TOO_MANY_REQUESTS } from "../http.ts";
import { logEvent } from "../logger.ts";
import type { RouteHandler, RouteKey } from "../router.ts";
import type { RateLimiter } from "../../services/rateLimit.ts";
import { createAuthRoutes } from "./auth.ts";
import type { CreateAuthRoutesOptions } from "./auth.ts";
import { healthRouteHandler } from "./health.ts";
import { listReviewVerdictsHandler, recordReviewVerdictHandler } from "./reviewVerdicts.ts";
import { createAdminRoutes, createUserHandler } from "./users.ts";
import { createWriteRoutes } from "./writes.ts";
import { createModelEditorRoutes } from "./modelEditor.ts";
import { createLayerRoutes } from "./layers.ts";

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

/** Route keys of the layer API (issues 23 and 31): whoami, the built-in listing, one layer by name, the namespaced read and the shared listing. */
export const WHOAMI_ROUTE_KEY: RouteKey = "GET /api/whoami";
export const LIST_LAYERS_ROUTE_KEY: RouteKey = "GET /api/layers";
export const LAYER_ROUTE_KEY: RouteKey = "GET /api/layers/:name";
export const USER_LAYER_ROUTE_KEY: RouteKey = "GET /api/layers/:owner/:name";
export const SHARED_LAYERS_ROUTE_KEY: RouteKey = "GET /api/shared-layers";
/** Route keys of the user surface (issue 28, ADR-0105 draft). */
export const CREATE_USER_ROUTE_KEY: RouteKey = "POST /api/users";
export const LIST_ADMIN_USERS_ROUTE_KEY: RouteKey = "GET /api/admin/users";
export const REVOKE_ADMIN_USER_ROUTE_KEY: RouteKey = "POST /api/admin/users/revoke";
/** Route keys of the write API (issues 29, 30, 31 and 36): the publish path is @owner/name on the wire. */
export const PUBLISH_LAYER_ROUTE_KEY: RouteKey = "PUT /api/layers/:owner/:name";
export const GESTURE_ROUTE_KEY: RouteKey = "POST /api/editor-sessions/gesture";
export const LAYER_VISIBILITY_ROUTE_KEY: RouteKey = "POST /api/layers/:owner/:name/visibility";
export const FREEZE_LAYER_ROUTE_KEY: RouteKey = "POST /api/layers/:owner/:name/freeze";
export const FORK_LAYER_ROUTE_KEY: RouteKey = "POST /api/layers/:owner/:name/fork";
/** Route keys of the model-editor session (issue 41): one resumable canvas per account. */
export const RESUME_MODEL_EDITOR_ROUTE_KEY: RouteKey = "GET /api/model-editor-session";
export const SAVE_MODEL_EDITOR_ROUTE_KEY: RouteKey = "PUT /api/model-editor-session";
export const CLOSE_MODEL_EDITOR_ROUTE_KEY: RouteKey = "DELETE /api/model-editor-session";
/** The rate-limit scope shared by the two verdict routes (issue 25). */
export const REVIEW_VERDICTS_RATE_LIMIT_SCOPE = "review-verdicts";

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
  /** The per-identity rate limiter of the limited routes (issue 25). */
  readonly rateLimiter: RateLimiter;
}

/** Wraps a handler with the credential check, attaching the identity to the call. */
function protect(handler: RouteHandler, checker: CredentialChecker): RouteHandler {
  return async (call) => {
    const auth = await checker.check(call.request);
    return handler({ ...call, auth });
  };
}

/**
 * Wraps a handler with the credential check and the per-identity rate
 * limit (issues 19, 25). The limit is consumed only after a successful
 * credential check: an unauthenticated request never spends anyone's
 * budget, and the counter is keyed by the authenticated identity, so
 * the limit is shared across server instances through the store.
 */
function protectWithRateLimit(
  handler: RouteHandler,
  checker: CredentialChecker,
  limiter: RateLimiter,
  scope: string,
): RouteHandler {
  return async (call) => {
    const auth = await checker.check(call.request);
    const subject = auth.identity.subject;
    const decision = await limiter.consume({ subject, scope });
    if (!decision.allowed) {
      logEvent({
        level: "WARNING",
        event: "rate.limit.exceeded",
        fields: { subject, scope, retryAfterSeconds: decision.retryAfterSeconds },
      });
      throw new HttpError({
        status: HTTP_STATUS_TOO_MANY_REQUESTS,
        code: "rate-limited",
        message: `too many requests on this route, retry after ${decision.retryAfterSeconds} seconds`,
        headers: { "retry-after": String(decision.retryAfterSeconds) },
      });
    }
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
  if (options.corpus !== undefined) {
    const layerRoutes = createLayerRoutes({ corpus: options.corpus });
    routes.set(WHOAMI_ROUTE_KEY, protect(layerRoutes.whoami, checker));
    routes.set(LIST_LAYERS_ROUTE_KEY, protect(layerRoutes.list, checker));
    routes.set(LAYER_ROUTE_KEY, protect(layerRoutes.byName, checker));
    // The cross-user reads of issue 31: the namespaced read and the
    // paginated shared listing, both behind the credential checker -
    // the visibility rules judge every record against the caller.
    routes.set(USER_LAYER_ROUTE_KEY, protect(layerRoutes.byUserFormalism, checker));
    routes.set(SHARED_LAYERS_ROUTE_KEY, protect(layerRoutes.sharedList, checker));
  }
  routes.set(LOGOUT_ROUTE_KEY, protect(authHandlers.logout, checker));
  routes.set(CREATE_USER_ROUTE_KEY, createUserHandler);
  const adminHandlers = createAdminRoutes({ config: auth });
  routes.set(LIST_ADMIN_USERS_ROUTE_KEY, protect(adminHandlers.listUsers, checker));
  routes.set(REVOKE_ADMIN_USER_ROUTE_KEY, protect(adminHandlers.revokeUser, checker));
  if (options.corpus !== undefined) {
    const writeHandlers = createWriteRoutes({ corpus: options.corpus });
    routes.set(PUBLISH_LAYER_ROUTE_KEY, protect(writeHandlers.publish, checker));
    routes.set(GESTURE_ROUTE_KEY, protect(writeHandlers.gesture, checker));
    // The model-editor session of issue 41: one resumable canvas per
    // account, always behind the credential middleware (a 401 the
    // client shows as the sign-in prompt, never an infinite spinner).
    const modelEditorHandlers = createModelEditorRoutes({ now: () => new Date().toISOString() });
    routes.set(RESUME_MODEL_EDITOR_ROUTE_KEY, protect(modelEditorHandlers.resume, checker));
    routes.set(SAVE_MODEL_EDITOR_ROUTE_KEY, protect(modelEditorHandlers.save, checker));
    routes.set(CLOSE_MODEL_EDITOR_ROUTE_KEY, protect(modelEditorHandlers.close, checker));
    routes.set(LAYER_VISIBILITY_ROUTE_KEY, protect(writeHandlers.visibility, checker));
    routes.set(FREEZE_LAYER_ROUTE_KEY, protect(writeHandlers.freeze, checker));
    routes.set(FORK_LAYER_ROUTE_KEY, protect(writeHandlers.fork, checker));
  }
  if (options.dailyReviewEnabled) {
    // The first routes that need the rate limit (issue 25): the two
    // verdict endpoints share one per-identity budget for their scope.
    routes.set(
      LIST_REVIEW_VERDICTS_ROUTE_KEY,
      protectWithRateLimit(listReviewVerdictsHandler, checker, options.rateLimiter, REVIEW_VERDICTS_RATE_LIMIT_SCOPE),
    );
    routes.set(
      RECORD_REVIEW_VERDICTS_ROUTE_KEY,
      protectWithRateLimit(recordReviewVerdictHandler, checker, options.rateLimiter, REVIEW_VERDICTS_RATE_LIMIT_SCOPE),
    );
  }
  return routes;
}
