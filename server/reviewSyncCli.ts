import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { InvalidConfigError } from "./models/errors.ts";
import { isJsonValue } from "./models/json.ts";
import { reviewVerdictFromJson } from "./models/dailyReview.ts";
import type { ReviewVerdict } from "./models/dailyReview.ts";
import { syncReviewVerdicts } from "./services/reviewSync.ts";
import type { CorrectionIssue } from "./services/reviewSync.ts";
import { CONSOLE_SINK, logEvent, setLogSink } from "./infrastructure/logger.ts";

// Agent-side entry point of the daily review feedback loop (issue 08,
// ADR-0102 draft), run by the developer agent:
//
//   node server/reviewSyncCli.ts
//
// It reads the recorded verdicts from the served GET /api/review-verdicts
// endpoint and opens one correction issue per refused proposed test that
// no open issue tracks yet. GitHub is written through gh only, never
// any other surface. The pure helpers are exported for the harness; the
// script body runs only when invoked directly.

/** Default base URL of the local server. */
export const DEFAULT_REVIEW_SYNC_BASE_URL = "http://127.0.0.1:4173";
/** Path of the verdict listing endpoint. */
export const REVIEW_VERDICTS_PATH = "/api/review-verdicts";
/** gh issue list page size of the open-issue scan. */
const GH_LIST_LIMIT = "200";

/** Fields of reviewSyncBaseUrl. */
export interface ReviewSyncBaseUrlOptions {
  readonly env: Readonly<Record<string, string | undefined>>;
}

/** Resolves and validates the sync base URL, throwing InvalidConfigError. */
export function reviewSyncBaseUrl(options: ReviewSyncBaseUrlOptions): string {
  const raw = options.env.REVIEW_SYNC_BASE_URL ?? DEFAULT_REVIEW_SYNC_BASE_URL;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("protocol is not http or https");
    }
    return parsed.toString().replace(/\/$/, "");
  } catch (error) {
    throw new InvalidConfigError({ name: "REVIEW_SYNC_BASE_URL", value: raw, cause: error });
  }
}

/** Fields of fetchServedVerdicts. */
export interface FetchServedVerdictsOptions {
  readonly baseUrl: string;
}

/**
 * Reads the verdicts through the served GET endpoint, failing loudly on
 * a non-2xx answer or a malformed payload - the agent never syncs from
 * a partial read.
 */
export async function fetchServedVerdicts(options: FetchServedVerdictsOptions): Promise<ReviewVerdict[]> {
  const response = await fetch(`${options.baseUrl}${REVIEW_VERDICTS_PATH}`);
  if (!response.ok) {
    throw new Error(`GET ${REVIEW_VERDICTS_PATH} answered ${response.status}`);
  }
  const payload: unknown = await response.json();
  if (!isJsonValue(payload) || typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    throw new Error(`GET ${REVIEW_VERDICTS_PATH} answered a malformed payload`);
  }
  // Justification: the guards above narrow the JSON value to its object member.
  const record = payload as Record<string, unknown>;
  const rawVerdicts = record.verdicts;
  if (!Array.isArray(rawVerdicts)) {
    throw new Error(`GET ${REVIEW_VERDICTS_PATH} answered no verdicts array`);
  }
  return rawVerdicts.map((value) => {
    if (!isJsonValue(value)) {
      throw new Error(`GET ${REVIEW_VERDICTS_PATH} answered a non-JSON verdict entry`);
    }
    return reviewVerdictFromJson(value);
  });
}

/** Lists the titles of the open issues, through gh only. */
export function listOpenIssueTitles(): string[] {
  const output = execFileSync(
    "gh",
    ["issue", "list", "--state", "open", "--json", "number,title", "--limit", GH_LIST_LIMIT],
    { encoding: "utf8" },
  );
  const parsed: unknown = JSON.parse(output);
  if (!Array.isArray(parsed)) {
    throw new Error("gh issue list answered a malformed payload");
  }
  return parsed.map((entry) => {
    if (typeof entry !== "object" || entry === null) {
      throw new Error("gh issue list answered a malformed entry");
    }
    // Justification: the object check above narrows to a record.
    const title = (entry as Record<string, unknown>).title;
    if (typeof title !== "string") {
      throw new Error("gh issue list answered an entry without a title");
    }
    return title;
  });
}

/** Fields of createCorrectionIssue. */
export interface CreateCorrectionIssueOptions {
  readonly issue: CorrectionIssue;
}

/** Opens one correction issue through gh only; returns the issue URL. */
export function createCorrectionIssue(options: CreateCorrectionIssueOptions): string {
  const output = execFileSync(
    "gh",
    ["issue", "create", "--title", options.issue.title, "--body", options.issue.body],
    { encoding: "utf8" },
  );
  return output.trim();
}

async function main(): Promise<void> {
  setLogSink(CONSOLE_SINK);
  const baseUrl = reviewSyncBaseUrl({ env: process.env });
  logEvent({ level: "INFO", event: "review.sync.started", fields: { baseUrl } });
  const result = await syncReviewVerdicts({
    fetchVerdicts: () => fetchServedVerdicts({ baseUrl }),
    listOpenIssueTitles: () => Promise.resolve(listOpenIssueTitles()),
    createIssue: (issue) => {
      const url = createCorrectionIssue({ issue });
      logEvent({ level: "INFO", event: "review.correction.opened", fields: { title: issue.title, url } });
    },
  });
  logEvent({
    level: "INFO",
    event: "review.sync.completed",
    fields: { refused: result.refused, alreadyTracked: result.alreadyTracked, created: result.created },
  });
  console.log(
    `review sync: ${result.refused} refused, ${result.alreadyTracked} already tracked, ${result.created} correction issue(s) opened`,
  );
}

// Run only as a script, so the harness can import the helpers above.
const invokedDirectly = process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1];
if (invokedDirectly) {
  void main().catch((error: unknown) => {
    console.error(`review sync failed: ${String(error)}`);
    process.exitCode = 1;
  });
}
