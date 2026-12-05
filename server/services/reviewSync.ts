import type { DailyTestId, PullRequestNumber, ReviewVerdict } from "../models/dailyReview.ts";

// The agent-side feedback loop of the daily review protocol (issue 08,
// ADR-0102 draft): every refused proposed test opens a correction issue
// before the next merge of daily into main. The planning is pure; the
// entry point (server/reviewSyncCli.ts) injects the real effects: the
// served GET /api/review-verdicts read, the gh open-issue listing and
// the gh issue creation.

/** A correction issue to open: title plus body. */
export interface CorrectionIssue {
  readonly title: string;
  readonly body: string;
}

/** Fields of correctionIssueTitle. */
export interface CorrectionIssueTitleOptions {
  readonly testId: DailyTestId;
  readonly pullRequest: PullRequestNumber;
}

/** The stable title of one refused test's correction issue (the dedup key). */
export function correctionIssueTitle(options: CorrectionIssueTitleOptions): string {
  return `correction: refused daily test ${options.testId} (PR #${options.pullRequest})`;
}

/** Builds the body of one refused test's correction issue. */
export function correctionIssueBody(verdict: ReviewVerdict): string {
  return [
    `The daily review refused a proposed daily test of PR #${verdict.pullRequest}.`,
    "",
    `- Test: ${verdict.testId}`,
    `- Verdict: ${verdict.verdict}`,
    `- Reason: ${verdict.reason ?? ""}`,
    `- Decided at: ${verdict.decidedAt}`,
    "",
    "Per the daily review protocol (docs/rebuild-plan.md section 4, ADR-0102 draft), a refused",
    "test opens this correction issue automatically before the next merge of `daily` into",
    "`main`. Fix the refused check, then propose it again in a new pull request.",
  ].join("\n");
}

/** Fields of planCorrectionIssues. */
export interface PlanCorrectionIssuesOptions {
  readonly verdicts: readonly ReviewVerdict[];
  readonly openIssueTitles: readonly string[];
}

/**
 * Plans one correction issue per refused verdict that no open issue
 * already tracks (the title is the dedup key). Accepted verdicts plan
 * nothing.
 */
export function planCorrectionIssues(options: PlanCorrectionIssuesOptions): CorrectionIssue[] {
  const tracked = new Set(options.openIssueTitles);
  const planned: CorrectionIssue[] = [];
  for (const verdict of options.verdicts) {
    if (verdict.verdict === "refused") {
      const title = correctionIssueTitle({ testId: verdict.testId, pullRequest: verdict.pullRequest });
      if (!tracked.has(title)) {
        planned.push({ title, body: correctionIssueBody(verdict) });
      }
      continue;
    }
    if (verdict.verdict === "accepted") {
      continue;
    }
    // Exhaustiveness guard: a new verdict kind must fail typecheck here.
    const unreachable: never = verdict.verdict;
    throw new Error(`unhandled verdict kind: ${JSON.stringify(unreachable)}`);
  }
  return planned;
}

/** The effects syncReviewVerdicts orchestrates, injected by the entry point. */
export interface SyncReviewVerdictsEffects {
  readonly fetchVerdicts: () => Promise<readonly ReviewVerdict[]>;
  readonly listOpenIssueTitles: () => Promise<readonly string[]>;
  readonly createIssue: (issue: CorrectionIssue) => void | Promise<void>;
}

/** The measured outcome of one sync run. */
export interface SyncReviewVerdictsResult {
  readonly refused: number;
  readonly alreadyTracked: number;
  readonly created: number;
}

/**
 * Runs the feedback loop: reads the verdicts, lists the open issues,
 * opens one correction issue per untracked refused test. Fail-closed:
 * a read failure propagates, never a silent pass.
 */
export async function syncReviewVerdicts(effects: SyncReviewVerdictsEffects): Promise<SyncReviewVerdictsResult> {
  const verdicts = await effects.fetchVerdicts();
  const openIssueTitles = await effects.listOpenIssueTitles();
  const planned = planCorrectionIssues({ verdicts, openIssueTitles });
  for (const issue of planned) {
    await effects.createIssue(issue);
  }
  const refused = verdicts.filter((verdict) => verdict.verdict === "refused").length;
  return { refused, alreadyTracked: refused - planned.length, created: planned.length };
}
