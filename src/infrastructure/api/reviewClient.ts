import type { BaseUrl } from "../../models/url.ts";
import { ReviewPanelError } from "../../services/reviewPanel.ts";
import type { PullRequestsSource, VerdictInput, VerdictsPort } from "../../services/reviewPanel.ts";
import { pullRequestNumber } from "../../models/reviewPanel.ts";

/** Path of the verdicts endpoint, shared with the server route table. */
export const REVIEW_VERDICTS_ENDPOINT_PATH = "/api/review-verdicts";

/** The public GitHub API listing of the open pull requests (public repo, no token). */
export const OPEN_PULL_REQUESTS_URL =
  "https://api.github.com/repos/saucisson-pn/layered-data/pulls?state=open&per_page=100";

/** HTTP status of an anonymous answer, named once. */
export const HTTP_STATUS_UNAUTHORIZED = 401;

/** The verdicts page size requested by the panel (one page, all records). */
export const VERDICTS_PAGE_LIMIT = 200;

/** Type guard for one open pull request as returned by the GitHub API. */
function isOpenPullRequestPayload(value: unknown): value is { number: number; body: string | null } {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return typeof record.number === "number" && (typeof record.body === "string" || record.body === null);
}

/**
 * The GitHub-API PullRequestsSource: the repository is public, so the
 * open pull requests and their bodies (which carry the proposed daily
 * tests) are readable without a token.
 */
export function createPullRequestsSource(): PullRequestsSource {
  return {
    async listOpen() {
      const response = await fetch(OPEN_PULL_REQUESTS_URL, { headers: { accept: "application/vnd.github+json" } });
      if (!response.ok) {
        throw new ReviewPanelError(`pull requests listing failed with status ${response.status}`, { status: response.status });
      }
      const payload: unknown = await response.json();
      if (!Array.isArray(payload)) {
        throw new ReviewPanelError("pull requests listing is not an array");
      }
      return payload.filter(isOpenPullRequestPayload).map((entry) => ({
        number: pullRequestNumber(entry.number),
        body: entry.body ?? "",
      }));
    },
  };
}

/**
 * The fetch-based VerdictsPort against a validated base URL. The sid
 * session cookie rides along via credentials: "include"; a 401 is a
 * typed ReviewPanelError so the page can send the visitor to sign in.
 */
export function createVerdictsClient(options: { readonly baseUrl: BaseUrl }): VerdictsPort {
  const { baseUrl } = options;
  return {
    async listVerdicts(): Promise<unknown> {
      const response = await fetch(`${baseUrl}${REVIEW_VERDICTS_ENDPOINT_PATH}?limit=${VERDICTS_PAGE_LIMIT}`, {
        headers: { accept: "application/json" },
        credentials: "include",
      });
      if (response.status === HTTP_STATUS_UNAUTHORIZED) {
        throw new ReviewPanelError("review-verdicts answered 401: anonymous", { status: 401 });
      }
      if (!response.ok) {
        throw new ReviewPanelError(`review-verdicts request failed with status ${response.status}`, { status: response.status });
      }
      return response.json();
    },
    async recordVerdict(input: VerdictInput): Promise<unknown> {
      // ADR-0102: a refusal carries a mandatory non-empty reason - the
      // client refuses to send a blank one instead of relying on the
      // server-side 400.
      if (input.verdict === "refused" && (input.reason === undefined || input.reason.trim() === "")) {
        throw new ReviewPanelError("a refused verdict requires a non-empty reason");
      }
      const response = await fetch(`${baseUrl}${REVIEW_VERDICTS_ENDPOINT_PATH}`, {
        method: "POST",
        headers: { accept: "application/json", "content-type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          test_id: input.testId,
          pull_request: input.pullRequest,
          verdict: input.verdict,
          reason: input.verdict === "refused" ? (input.reason as string) : null,
        }),
      });
      if (response.status === HTTP_STATUS_UNAUTHORIZED) {
        throw new ReviewPanelError("recording a verdict answered 401: anonymous", { status: 401 });
      }
      if (!response.ok) {
        throw new ReviewPanelError(`recording a verdict failed with status ${response.status}`, { status: response.status });
      }
      return response.json();
    },
  };
}
