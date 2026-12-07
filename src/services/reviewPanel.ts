import { extractProposedTests, parseVerdictsPage, pendingProposedTests } from "../models/reviewPanel.ts";
import type { ProposedTest, ProposedTestId, PullRequestNumber, VerdictRecordView } from "../models/reviewPanel.ts";

// Ports of the review panel (issue 21): where the open pull requests
// come from and where the verdicts go. I/O lives in infrastructure,
// behind these interfaces.

/** One open pull request as the panel needs it. */
export interface OpenPullRequest {
  readonly number: PullRequestNumber;
  readonly body: string;
}

/** Transport-agnostic source of the open pull requests. */
export interface PullRequestsSource {
  listOpen(): Promise<readonly OpenPullRequest[]>;
}

/** The verdict input posted to the server. */
export interface VerdictInput {
  readonly testId: ProposedTestId;
  readonly pullRequest: PullRequestNumber;
  readonly verdict: "accepted" | "refused";
  readonly reason?: string | undefined;
}

/** Transport-agnostic verdict store client. */
export interface VerdictsPort {
  listVerdicts(): Promise<unknown>;
  recordVerdict(input: VerdictInput): Promise<unknown>;
}

/** Typed error of the review panel ports; the cause chain is preserved. */
export class ReviewPanelError extends Error {
  /** The HTTP status of the failed answer, when known. */
  readonly status: number | undefined;

  /** @param message log message; @param options optional cause and status */
  constructor(message: string, options?: { cause?: unknown; status?: number }) {
    super(message, options);
    this.name = "ReviewPanelError";
    this.status = options?.status;
  }
}

/** Fields of loadPendingTests. */
export interface LoadPendingTestsOptions {
  readonly source: PullRequestsSource;
  readonly verdicts: VerdictsPort;
}

/** The loaded panel data: pending proposed tests plus all verdicts. */
export interface PendingReview {
  readonly pending: readonly ProposedTest[];
  readonly recorded: readonly VerdictRecordView[];
}

/**
 * Loads the pending proposed tests: the proposed tests of every open
 * pull request minus those with a recorded verdict. Throws
 * ReviewPanelError when the verdicts answer fails its contract.
 */
export async function loadPendingTests(options: LoadPendingTestsOptions): Promise<PendingReview> {
  const { source, verdicts } = options;
  const [pullRequests, verdictsPage] = await Promise.all([source.listOpen(), verdicts.listVerdicts()]);
  const recorded = parseVerdictsPage(verdictsPage);
  if (recorded === undefined) {
    throw new ReviewPanelError("review-verdicts payload does not match the domain type");
  }
  const proposed = pullRequests.flatMap((pullRequest) =>
    extractProposedTests({ pullRequest: pullRequest.number, body: pullRequest.body }),
  );
  return { pending: pendingProposedTests(proposed, recorded), recorded };
}
