import type { AuthConfig } from "../../models/settings.ts";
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

// The route table of the app server, built from the resolved config.
// GET /api/health stays public (the deploy canary reads it); every
// other /api/* route and /auth/me + /auth/logout run through the
// credential checker of issue 19 - with AUTH_DISABLED=1 it resolves to
// the development identity, in production it enforces the three
// credentials. /auth/login and /auth/callback stay public by design.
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
/** The rate-limit scope shared by the two verdict routes (issue 25). */
export const REVIEW_VERDICTS_RATE_LIMIT_SCOPE = "review-verdicts";

/** Fields of buildRouteTable. */
export interface BuildRouteTableOptions {
  readonly dailyReviewEnabled: boolean;
  readonly auth: AuthConfig;
  readonly checker: CredentialChecker;
  readonly authRoutes: Omit<CreateAuthRoutesOptions, "config">;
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
  routes.set(LOGOUT_ROUTE_KEY, protect(authHandlers.logout, checker));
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
