// Domain model of the review panel (issue 21): the pending proposed
// daily tests of the open pull requests, and the recorded verdicts
// that decide which of them are still pending. Pure: no fetch, no
// React, no server imports.

/** One proposed daily test, parsed from a pull request body. */
export interface ProposedTest {
  readonly testId: string;
  readonly pullRequest: number;
}

/** One recorded verdict as served by GET /api/review-verdicts. */
export interface VerdictRecordView {
  readonly testId: string;
  readonly verdict: "accepted" | "refused";
  readonly reason: string | null;
  readonly decidedAt: string;
}

/** The pattern of a proposed test id inside a PR body: pr-<N>-<k>. */
const PROPOSED_TEST_ID_PATTERN = /^pr-[1-9][0-9]*-[1-9][0-9]*$/;
const PROPOSED_TEST_ID_GLOBAL = /pr-[1-9][0-9]*-[1-9][0-9]*/g;

/** Fields of extractProposedTests. */
export interface ExtractProposedTestsOptions {
  readonly pullRequest: number;
  readonly body: string;
}

/**
 * Extracts the proposed daily tests of one pull request from its body
 * (the PR template proposes pr-<pr number>-<index> tests), deduplicated
 * and sorted by test id. Malformed lookalikes are ignored.
 */
export function extractProposedTests(options: ExtractProposedTestsOptions): ProposedTest[] {
  const { pullRequest, body } = options;
  const seen = new Set<string>();
  const tests: ProposedTest[] = [];
  for (const match of body.matchAll(PROPOSED_TEST_ID_GLOBAL)) {
    const testId = match[0];
    if (!PROPOSED_TEST_ID_PATTERN.test(testId) || seen.has(testId)) {
      continue;
    }
    seen.add(testId);
    tests.push({ testId, pullRequest });
  }
  return tests.sort((left, right) => left.testId.localeCompare(right.testId));
}

/** Type guard narrowing an unknown value to the verdicts page payload. */
export function isVerdictsPage(payload: unknown): payload is { verdicts: VerdictRecordView[] } {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    return false;
  }
  const verdicts = (payload as Record<string, unknown>).verdicts;
  if (!Array.isArray(verdicts)) {
    return false;
  }
  return verdicts.every((entry) => {
    if (typeof entry !== "object" || entry === null) {
      return false;
    }
    const record = entry as Record<string, unknown>;
    return (
      typeof record.test_id === "string" &&
      typeof record.pull_request === "number" &&
      (record.verdict === "accepted" || record.verdict === "refused") &&
      (typeof record.reason === "string" || record.reason === null) &&
      typeof record.decided_at === "string"
    );
  });
}

/** Narrows a validated verdicts page to view records. */
export function verdictRecordsOf(page: { verdicts: VerdictRecordView[] }): VerdictRecordView[] {
  return page.verdicts;
}

/**
 * The pending proposed tests: the proposed ones with no recorded
 * verdict yet, sorted by test id.
 */
export function pendingProposedTests(
  proposed: readonly ProposedTest[],
  verdicts: readonly VerdictRecordView[],
): ProposedTest[] {
  const decided = new Set(verdicts.map((verdict) => verdict.testId));
  return proposed.filter((test) => !decided.has(test.testId));
}
