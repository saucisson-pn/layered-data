import type { BaseUrl } from "../../models/url.ts";
import { ReviewPanelError } from "../../services/reviewPanel.ts";
import type { PullRequestsSource, VerdictInput, VerdictsPort } from "../../services/reviewPanel.ts";
import { pullRequestNumber } from "../../models/reviewPanel.ts";

/** Path of the verdicts endpoint, shared with the server route table. */
export const REVIEW_VERDICTS_ENDPOINT_PATH = "/api/review-verdicts";

/** The public GitHub API listing of the open pull requests (public repo, no token). */
export const OPEN_PULL_REQUESTS_URL =
  "https://api.github.com/repos/saucisson-pn/layered-data/pulls?state=open&per_page=100";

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
      const response = await fetch(`${baseUrl}${REVIEW_VERDICTS_ENDPOINT_PATH}?limit=200`, {
        headers: { accept: "application/json" },
        credentials: "include",
      });
      if (response.status === 401) {
        throw new ReviewPanelError("review-verdicts answered 401: anonymous", { status: 401 });
      }
      if (!response.ok) {
        throw new ReviewPanelError(`review-verdicts request failed with status ${response.status}`, { status: response.status });
      }
      return response.json();
    },
    async recordVerdict(input: VerdictInput): Promise<unknown> {
      const response = await fetch(`${baseUrl}${REVIEW_VERDICTS_ENDPOINT_PATH}`, {
        method: "POST",
        headers: { accept: "application/json", "content-type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          test_id: input.testId,
          pull_request: input.pullRequest,
          verdict: input.verdict,
          reason: input.verdict === "refused" ? (input.reason ?? "") : null,
        }),
      });
      if (response.status === 401) {
        throw new ReviewPanelError("recording a verdict answered 401: anonymous", { status: 401 });
      }
      if (!response.ok) {
        throw new ReviewPanelError(`recording a verdict failed with status ${response.status}`, { status: response.status });
      }
      return response.json();
    },
  };
}
