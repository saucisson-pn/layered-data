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
export async function recordVerdict(options: RecordVerdictOptions): Promise<ReviewVerdict> {
  const { store, input, decidedAt } = options;
  const key = verdictStoreKey(input.testId);
  const verdict = buildReviewVerdict({ input, decidedAt });
  // Atomic check-and-set: setIfAbsent makes the append-only rule hold
  // under concurrent POSTs, not just sequential ones.
  const written = await store.setIfAbsent({ key, value: reviewVerdictToJson(verdict) });
  if (!written) {
    throw new VerdictAlreadyRecordedError({ testId: input.testId });
  }
  return verdict;
}

/** Fields of getVerdict. */
export interface GetVerdictOptions {
  readonly store: StateStore;
  readonly testId: DailyTestId;
}

/** Reads one proposed test's verdict, undefined when none is recorded. */
export async function getVerdict(options: GetVerdictOptions): Promise<ReviewVerdict | undefined> {
  const raw = await options.store.get(verdictStoreKey(options.testId));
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
export async function listVerdicts(options: ListVerdictsOptions): Promise<ReviewVerdict[]> {
  const { store } = options;
  const keys = await store.keys(REVIEW_VERDICTS_NAMESPACE);
  const verdicts: ReviewVerdict[] = [];
  for (const key of keys) {
    const raw = await store.get(key);
    if (raw === undefined) {
      throw new InvalidReviewVerdictError({ payload: key, violation: "listed verdict record is missing" });
    }
    verdicts.push(reviewVerdictFromJson(raw));
  }
  return verdicts;
}
