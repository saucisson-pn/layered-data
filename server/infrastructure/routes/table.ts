import type { RouteHandler, RouteKey } from "../router.ts";
import { healthRouteHandler } from "./health.ts";
import { listReviewVerdictsHandler, recordReviewVerdictHandler } from "./reviewVerdicts.ts";

// The route table of the app server, built from the resolved config so
// the DAILY_REVIEW_ENABLED flag gates the verdict endpoints in one
// testable place: health always, /api/review-verdicts only when the
// daily review protocol is enabled (issue 08, ADR-0102 draft).

/** Route key of the liveness endpoint. */
export const HEALTH_ROUTE_KEY: RouteKey = "GET /api/health";
/** Route key of the verdict listing endpoint. */
export const LIST_REVIEW_VERDICTS_ROUTE_KEY: RouteKey = "GET /api/review-verdicts";
/** Route key of the verdict recording endpoint. */
export const RECORD_REVIEW_VERDICTS_ROUTE_KEY: RouteKey = "POST /api/review-verdicts";

/** Fields of buildRouteTable. */
export interface BuildRouteTableOptions {
  readonly dailyReviewEnabled: boolean;
}

/** Builds the route table for the given configuration. */
export function buildRouteTable(options: BuildRouteTableOptions): Map<RouteKey, RouteHandler> {
  const routes = new Map<RouteKey, RouteHandler>([[HEALTH_ROUTE_KEY, healthRouteHandler]]);
  if (options.dailyReviewEnabled) {
    routes.set(LIST_REVIEW_VERDICTS_ROUTE_KEY, listReviewVerdictsHandler);
    routes.set(RECORD_REVIEW_VERDICTS_ROUTE_KEY, recordReviewVerdictHandler);
  }
  return routes;
}
