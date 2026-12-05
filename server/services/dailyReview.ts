import { InvalidReviewVerdictError, VerdictAlreadyRecordedError } from "../models/errors.ts";
import {
  REVIEW_VERDICTS_NAMESPACE,
  buildReviewVerdict,
  reviewVerdictFromJson,
  reviewVerdictToJson,
  verdictStoreKey,
} from "../models/dailyReview.ts";
import type { DailyTestId, IsoTimestamp, ReviewVerdict, ReviewVerdictInput } from "../models/dailyReview.ts";
import type { StateStore } from "./ports.ts";

// The daily review service (issue 08): verdict records are written and
// read through the one StateStore contract, so the durable PostgreSQL
// implementation of issue 06 makes them durable without any change
// here. Records are append-only: one verdict per proposed test, a
// second record for the same test throws VerdictAlreadyRecordedError.

/** Fields of recordVerdict. */
export interface RecordVerdictOptions {
  readonly store: StateStore;
  readonly input: ReviewVerdictInput;
  readonly decidedAt: IsoTimestamp;
}

/**
 * Records one verdict for a proposed test, throwing
 * VerdictAlreadyRecordedError when the test already has its record.
 */
export function recordVerdict(options: RecordVerdictOptions): ReviewVerdict {
  const { store, input, decidedAt } = options;
  const key = verdictStoreKey(input.testId);
  if (store.get(key) !== undefined) {
    throw new VerdictAlreadyRecordedError({ testId: input.testId });
  }
  const verdict = buildReviewVerdict({ input, decidedAt });
  store.set({ key, value: reviewVerdictToJson(verdict) });
  return verdict;
}

/** Fields of getVerdict. */
export interface GetVerdictOptions {
  readonly store: StateStore;
  readonly testId: DailyTestId;
}

/** Reads one proposed test's verdict, undefined when none is recorded. */
export function getVerdict(options: GetVerdictOptions): ReviewVerdict | undefined {
  const raw = options.store.get(verdictStoreKey(options.testId));
  if (raw === undefined) {
    return undefined;
  }
  return reviewVerdictFromJson(raw);
}

/** Fields of listVerdicts. */
export interface ListVerdictsOptions {
  readonly store: StateStore;
}

/**
 * Lists every recorded verdict, sorted by store key (the contract's
 * keys() order). A corrupt stored record is rejected loudly by the
 * contract parser, never skipped silently.
 */
export function listVerdicts(options: ListVerdictsOptions): ReviewVerdict[] {
  const { store } = options;
  return store.keys(REVIEW_VERDICTS_NAMESPACE).map((key) => {
    const raw = store.get(key);
    if (raw === undefined) {
      throw new InvalidReviewVerdictError({ payload: key, violation: "listed verdict record is missing" });
    }
    return reviewVerdictFromJson(raw);
  });
}
