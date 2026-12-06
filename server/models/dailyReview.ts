import { InvalidReviewVerdictError } from "./errors.ts";
import type { JsonValue } from "./json.ts";
import { NAMESPACE_SEPARATOR, storeKey, storeNamespaceOf } from "./store.ts";
import type { StoreKey, StoreNamespace } from "./store.ts";

// The verdict record contract of the daily review protocol (issue 08,
// ADR-0102 draft). One append-only record per proposed daily test,
// written through the state store under the review-verdicts namespace.
// The record is versioned (schema_version); an unknown version is
// rejected loudly at read time (engineering-rules F5), never coerced.
// Wire field names are snake_case, matching the ledger shape of
// engineering-rules N8.4.

/** The schema version this contract writes; unknown versions are rejected on read. */
export const REVIEW_VERDICT_SCHEMA_VERSION = 1;

/** The closed set of verdicts a human records on a proposed daily test. */
export type ReviewVerdictKind = "accepted" | "refused";

/** A proposed daily test identifier: "pr-<pull request number>-<index>". */
export type DailyTestId = string & { readonly __dailyTestId: "DailyTestId" };

/** A GitHub pull request number, a validated positive integer. */
export type PullRequestNumber = number & { readonly __pullRequestNumber: "PullRequestNumber" };

/** An ISO 8601 UTC timestamp in the exact shape Date.toISOString emits. */
export type IsoTimestamp = string & { readonly __isoTimestamp: "IsoTimestamp" };

const DAILY_TEST_ID_PATTERN = /^pr-[1-9][0-9]*-[1-9][0-9]*$/;
const ISO_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** The state-store namespace holding every verdict record. */
export const REVIEW_VERDICTS_NAMESPACE: StoreNamespace = storeNamespaceOf("review-verdicts");

/** Fields of reject. */
interface RejectOptions {
  readonly payload: unknown;
  readonly violation: string;
}

/** Throws the typed contract error; every validator funnels through here. */
function reject(options: RejectOptions): never {
  throw new InvalidReviewVerdictError({ payload: options.payload, violation: options.violation });
}

/**
 * Validates a raw string into a DailyTestId, throwing
 * InvalidReviewVerdictError on a malformed shape.
 */
export function dailyTestId(value: string): DailyTestId {
  if (!DAILY_TEST_ID_PATTERN.test(value)) {
    reject({ payload: value, violation: "test_id must match pr-<pull request number>-<index>" });
  }
  // Justification: the pattern above guarantees the brand is sound.
  return value as DailyTestId;
}

/**
 * Validates a raw number into a PullRequestNumber, throwing
 * InvalidReviewVerdictError on a non-integer or non-positive value.
 */
export function pullRequestNumber(value: number): PullRequestNumber {
  if (!Number.isInteger(value) || value <= 0) {
    reject({ payload: value, violation: "pull_request must be a positive integer" });
  }
  // Justification: the checks above guarantee the brand is sound.
  return value as PullRequestNumber;
}

/**
 * Validates a raw string into an IsoTimestamp, throwing
 * InvalidReviewVerdictError unless it is a real UTC toISOString value.
 */
export function isoTimestamp(value: string): IsoTimestamp {
  if (!ISO_TIMESTAMP_PATTERN.test(value) || Number.isNaN(Date.parse(value))) {
    reject({ payload: value, violation: "decided_at must be an ISO 8601 UTC timestamp" });
  }
  // Justification: the pattern and parse check above guarantee the brand is sound.
  return value as IsoTimestamp;
}

/** What a poster sends to record a verdict, before the server stamps it. */
export interface ReviewVerdictInput {
  readonly testId: DailyTestId;
  readonly pullRequest: PullRequestNumber;
  readonly verdict: ReviewVerdictKind;
  readonly reason?: string | null;
}

/** The stored verdict record: the input plus schema version and timestamp. */
export interface ReviewVerdict {
  readonly schemaVersion: typeof REVIEW_VERDICT_SCHEMA_VERSION;
  readonly testId: DailyTestId;
  readonly pullRequest: PullRequestNumber;
  readonly verdict: ReviewVerdictKind;
  readonly reason: string | null;
  readonly decidedAt: IsoTimestamp;
}

/** Fields of one object-field read on an untrusted payload. */
interface ReadFieldOptions {
  readonly record: Record<string, unknown>;
  readonly field: string;
}

function readField(options: ReadFieldOptions): unknown {
  return options.record[options.field];
}

/**
 * Validates an untrusted payload into a ReviewVerdictInput, throwing
 * InvalidReviewVerdictError naming the violated rule. A refusal must
 * carry a non-empty reason; an acceptance may omit it.
 */
export function parseReviewVerdictInput(payload: unknown): ReviewVerdictInput {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    reject({ payload: payload, violation: "payload must be a JSON object" });
  }
  // Justification: typeof and the null/array checks narrow to a record.
  const record = payload as Record<string, unknown>;
  const rawTestId = readField({ record: record, field: "test_id" });
  if (typeof rawTestId !== "string") {
    reject({ payload: payload, violation: "test_id must be a string" });
  }
  const rawPullRequest = readField({ record: record, field: "pull_request" });
  if (typeof rawPullRequest !== "number") {
    reject({ payload: payload, violation: "pull_request must be a number" });
  }
  const rawVerdict = readField({ record: record, field: "verdict" });
  if (rawVerdict !== "accepted" && rawVerdict !== "refused") {
    reject({ payload: payload, violation: "verdict must be accepted or refused" });
  }
  const rawReason = readField({ record: record, field: "reason" });
  if (rawReason !== undefined && rawReason !== null && typeof rawReason !== "string") {
    reject({ payload: payload, violation: "reason must be a string or null" });
  }
  if (rawVerdict === "refused" && (typeof rawReason !== "string" || rawReason.trim() === "")) {
    reject({ payload: payload, violation: "a refused verdict must carry a non-empty reason" });
  }
  return {
    testId: dailyTestId(rawTestId),
    pullRequest: pullRequestNumber(rawPullRequest),
    verdict: rawVerdict,
    ...(rawReason === undefined ? {} : { reason: rawReason }),
  };
}

/**
 * Validates a stored JSON value into a ReviewVerdict, throwing
 * InvalidReviewVerdictError on an unknown schema_version (loud, per
 * engineering-rules F5) or any violated field rule.
 */
export function parseReviewVerdictRecord(value: JsonValue): ReviewVerdict {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    reject({ payload: value, violation: "record must be a JSON object" });
  }
  const schemaVersion = readField({ record: value, field: "schema_version" });
  if (schemaVersion !== REVIEW_VERDICT_SCHEMA_VERSION) {
    reject({ payload: value, violation: `unsupported schema_version: ${JSON.stringify(schemaVersion)}` });
  }
  const rawTestId = readField({ record: value, field: "test_id" });
  if (typeof rawTestId !== "string") {
    reject({ payload: value, violation: "test_id must be a string" });
  }
  const rawPullRequest = readField({ record: value, field: "pull_request" });
  if (typeof rawPullRequest !== "number") {
    reject({ payload: value, violation: "pull_request must be a number" });
  }
  const rawVerdict = readField({ record: value, field: "verdict" });
  if (rawVerdict !== "accepted" && rawVerdict !== "refused") {
    reject({ payload: value, violation: "verdict must be accepted or refused" });
  }
  const rawReason = readField({ record: value, field: "reason" });
  if (rawReason !== null && typeof rawReason !== "string") {
    reject({ payload: value, violation: "reason must be a string or null" });
  }
  const rawDecidedAt = readField({ record: value, field: "decided_at" });
  if (typeof rawDecidedAt !== "string") {
    reject({ payload: value, violation: "decided_at must be a string" });
  }
  return {
    schemaVersion: REVIEW_VERDICT_SCHEMA_VERSION,
    testId: dailyTestId(rawTestId),
    pullRequest: pullRequestNumber(rawPullRequest),
    verdict: rawVerdict,
    reason: rawReason,
    decidedAt: isoTimestamp(rawDecidedAt),
  };
}

/** Fields of buildReviewVerdict. */
export interface BuildReviewVerdictOptions {
  readonly input: ReviewVerdictInput;
  readonly decidedAt: IsoTimestamp;
}

/**
 * Stamps a validated input into the stored record: schema version and
 * decision timestamp come from the server, never from the poster.
 */
export function buildReviewVerdict(options: BuildReviewVerdictOptions): ReviewVerdict {
  const { input, decidedAt } = options;
  return {
    schemaVersion: REVIEW_VERDICT_SCHEMA_VERSION,
    testId: input.testId,
    pullRequest: input.pullRequest,
    verdict: input.verdict,
    reason: input.reason ?? null,
    decidedAt,
  };
}

/** Serializes a stored record to its wire JSON shape. */
export function reviewVerdictToJson(verdict: ReviewVerdict): JsonValue {
  return {
    schema_version: verdict.schemaVersion,
    test_id: verdict.testId,
    pull_request: verdict.pullRequest,
    verdict: verdict.verdict,
    reason: verdict.reason,
    decided_at: verdict.decidedAt,
  };
}

/** Validates a wire JSON value back into a stored record (loud on unknown versions). */
export function reviewVerdictFromJson(value: JsonValue): ReviewVerdict {
  return parseReviewVerdictRecord(value);
}

/** The state-store key of one proposed test's verdict record. */
export function verdictStoreKey(testId: DailyTestId): StoreKey {
  return storeKey(`${REVIEW_VERDICTS_NAMESPACE}${NAMESPACE_SEPARATOR}${testId}`);
}
