import { HttpError, InvalidReviewVerdictError, VerdictAlreadyRecordedError } from "../../models/errors.ts";
import { isoTimestamp, parseReviewVerdictInput, reviewVerdictToJson } from "../../models/dailyReview.ts";
import { listVerdicts, recordVerdict } from "../../services/dailyReview.ts";
import {
  HTTP_STATUS_BAD_REQUEST,
  HTTP_STATUS_CONFLICT,
  HTTP_STATUS_CREATED,
  HTTP_STATUS_OK,
  MAX_BODY_BYTES,
  parseListPagination,
  readJsonBody,
  sendJson,
} from "../http.ts";
import { logEvent } from "../logger.ts";
import type { RouteHandler } from "../router.ts";

// The /api/review-verdicts routes of the daily review protocol (issue
// 08, ADR-0102 draft), registered only behind the DAILY_REVIEW_ENABLED
// flag. GET lists every recorded verdict - the developer agent's read
// path; POST records one verdict, append-only, with the server stamping
// schema version and decision time. Errors are truthful typed codes:
// 400 invalid-verdict, 409 verdict-already-recorded.

/** Handles GET /api/review-verdicts: one page of the verdicts, sorted by test id. */
export const listReviewVerdictsHandler: RouteHandler = async ({ request, response, context }) => {
  const { limit, offset } = parseListPagination({ request });
  const all = await listVerdicts({ store: context.store });
  const verdicts = all.slice(offset, offset + limit);
  logEvent({
    level: "DEBUG",
    event: "review.verdicts.listed",
    fields: { count: verdicts.length, total: all.length, limit, offset },
  });
  sendJson({
    response,
    status: HTTP_STATUS_OK,
    payload: { verdicts: verdicts.map(reviewVerdictToJson), total: all.length, limit, offset },
  });
};

/** Handles POST /api/review-verdicts: records one verdict, 201 on success. */
export const recordReviewVerdictHandler: RouteHandler = async ({ request, response, context }) => {
  const payload = await readJsonBody({ request, limitBytes: MAX_BODY_BYTES });
  let input;
  try {
    input = parseReviewVerdictInput(payload);
  } catch (error) {
    if (error instanceof InvalidReviewVerdictError) {
      throw new HttpError({
        status: HTTP_STATUS_BAD_REQUEST,
        code: "invalid-verdict",
        message: `invalid review verdict: ${error.violation}`,
        cause: error,
      });
    }
    throw error;
  }
  let verdict;
  try {
    verdict = await recordVerdict({
      store: context.store,
      input,
      decidedAt: isoTimestamp(new Date().toISOString()),
    });
  } catch (error) {
    if (error instanceof VerdictAlreadyRecordedError) {
      throw new HttpError({
        status: HTTP_STATUS_CONFLICT,
        code: "verdict-already-recorded",
        message: `a verdict is already recorded for ${input.testId}`,
        cause: error,
      });
    }
    throw error;
  }
  logEvent({
    level: "INFO",
    event: "review.verdict.recorded",
    fields: { testId: verdict.testId, pullRequest: verdict.pullRequest, verdict: verdict.verdict },
  });
  sendJson({ response, status: HTTP_STATUS_CREATED, payload: { verdict: reviewVerdictToJson(verdict) } });
};
