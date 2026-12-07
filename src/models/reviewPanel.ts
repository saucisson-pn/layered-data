// Domain model of the review panel (issue 21): the pending proposed
// daily tests of the open pull requests, and the recorded verdicts
// that decide which of them are still pending. Pure: no fetch, no
// React, no server imports.

/** A proposed daily test identifier, produced by proposedTestId only. */
export type ProposedTestId = string & { readonly __proposedTestId: "ProposedTestId" };

/** A pull request number, produced by pullRequestNumber only. */
export type PullRequestNumber = number & { readonly __pullRequestNumber: "PullRequestNumber" };

/**
 * Validates a raw string into the branded ProposedTestId; throws on a
 * malformed shape.
 */
export function proposedTestId(value: string): ProposedTestId {
  if (!PROPOSED_TEST_ID_PATTERN.test(value)) {
    throw new Error(`proposed test id must match pr-<pull request number>-<index>: ${value}`);
  }
  // Justification: the pattern above guarantees the brand is sound.
  return value as ProposedTestId;
}

/** Validates a raw number into the branded PullRequestNumber. */
export function pullRequestNumber(value: number): PullRequestNumber {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`pull request number must be a positive integer: ${value}`);
  }
  // Justification: the check above guarantees the brand is sound.
  return value as PullRequestNumber;
}

/** One proposed daily test, parsed from a pull request body. */
export interface ProposedTest {
  readonly testId: ProposedTestId;
  readonly pullRequest: PullRequestNumber;
}

/** One recorded verdict as served by GET /api/review-verdicts. */
export interface VerdictRecordView {
  readonly testId: ProposedTestId;
  readonly verdict: "accepted" | "refused";
  readonly reason: string | null;
  readonly decidedAt: string;
}

/** The pattern of a proposed test id inside a PR body: pr-<N>-<k>. */
const PROPOSED_TEST_ID_PATTERN = /^pr-[1-9][0-9]*-[1-9][0-9]*$/;
const PROPOSED_TEST_ID_GLOBAL = /\bpr-[1-9][0-9]*-[1-9][0-9]*\b/g;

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
  const expectedPrefix = `pr-${pullRequest}-`;
  for (const match of body.matchAll(PROPOSED_TEST_ID_GLOBAL)) {
    const testId = match[0];
    // Only the tests this PR proposes: the id's PR number must match.
    if (!testId.startsWith(expectedPrefix) || !PROPOSED_TEST_ID_PATTERN.test(testId) || seen.has(testId)) {
      continue;
    }
    seen.add(testId);
    tests.push({ testId: proposedTestId(testId), pullRequest: pullRequestNumber(pullRequest) });
  }
  return tests.sort((left, right) => left.testId.localeCompare(right.testId));
}

/** The raw wire shape of one verdict record (snake_case, N8.4). */
interface VerdictRecordWire {
  readonly test_id: string;
  readonly pull_request: number;
  readonly verdict: "accepted" | "refused";
  readonly reason: string | null;
  readonly decided_at: string;
}

/** Type guard for one raw verdict record. */
function isVerdictRecordWire(value: unknown): value is VerdictRecordWire {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.test_id === "string" &&
    PROPOSED_TEST_ID_PATTERN.test(record.test_id) &&
    typeof record.pull_request === "number" &&
    Number.isInteger(record.pull_request) &&
    record.pull_request > 0 &&
    (record.verdict === "accepted" || record.verdict === "refused") &&
    // ADR-0102 contract: a refusal carries a mandatory non-empty reason.
    (record.verdict === "refused" ? typeof record.reason === "string" && record.reason.trim() !== "" : typeof record.reason === "string" || record.reason === null) &&
    typeof record.decided_at === "string"
  );
}

/**
 * Validates the GET /api/review-verdicts page at the boundary and maps
 * the wire records to view records; undefined when malformed.
 */
export function parseVerdictsPage(payload: unknown): VerdictRecordView[] | undefined {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    return undefined;
  }
  const verdicts = (payload as Record<string, unknown>).verdicts;
  if (!Array.isArray(verdicts) || !verdicts.every(isVerdictRecordWire)) {
    return undefined;
  }
  return verdicts.map((record) => ({
    testId: proposedTestId(record.test_id),
    verdict: record.verdict,
    reason: record.reason,
    decidedAt: record.decided_at,
  }));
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
