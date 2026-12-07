import assert from "node:assert/strict";
import { testAuthDeps } from "./authStubs.ts";
import { testCorpus } from "./corpusStubs.ts";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import { dailyTestId, isoTimestamp, parseReviewVerdictInput, pullRequestNumber } from "../../server/models/dailyReview.ts";
import type { ReviewVerdict } from "../../server/models/dailyReview.ts";
import { buildRouteTable } from "../../server/infrastructure/routes/table.ts";
import { createAppServer } from "../../server/infrastructure/server.ts";
import { createMemoryStore } from "../../server/infrastructure/store/memory.ts";
import { correctionIssueBody, correctionIssueTitle, planCorrectionIssues, syncReviewVerdicts } from "../../server/services/reviewSync.ts";
import type { CorrectionIssue } from "../../server/services/reviewSync.ts";
import { DEFAULT_REVIEW_SYNC_BASE_URL, fetchServedVerdicts, reviewSyncBaseUrl } from "../../server/reviewSyncCli.ts";
import type { ReviewSyncBaseUrl } from "../../server/reviewSyncCli.ts";

const corpusFixture = testCorpus();

// Tests of the agent-side feedback loop (issue 08): the correction-issue
// planner (refused only, dedup by title, body carries the reason), the
// fail-closed sync orchestration with injected effects, and one
// end-to-end run against a real booted server - the served GET read, the
// planned issues, the injected gh.

interface VerdictSpec {
  readonly testId: string;
  readonly kind: "accepted" | "refused";
  readonly reason: string | null;
}

function verdict(spec: VerdictSpec): ReviewVerdict {
  const { testId, kind, reason } = spec;
  const input = parseReviewVerdictInput({
    test_id: testId,
    pull_request: Number.parseInt(testId.split("-")[1] ?? "0", 10),
    verdict: kind,
    ...(reason === null ? {} : { reason }),
  });
  return {
    schemaVersion: 1,
    testId: input.testId,
    pullRequest: input.pullRequest,
    verdict: input.verdict,
    reason: reason ?? null,
    decidedAt: isoTimestamp("2026-12-05T15:00:00.000Z"),
  };
}

const REFUSED_1 = verdict({ testId: "pr-100-1", kind: "refused", reason: "the copy reads wrong" });
const REFUSED_2 = verdict({ testId: "pr-100-2", kind: "refused", reason: "the panel is unreachable" });
const ACCEPTED_3 = verdict({ testId: "pr-100-3", kind: "accepted", reason: null });

void describe("review sync planner", () => {
  void it("builds the stable correction title", () => {
    assert.equal(
      correctionIssueTitle({ testId: dailyTestId("pr-100-1"), pullRequest: pullRequestNumber(100) }),
      "correction: refused daily test pr-100-1 (PR #100)",
    );
  });

  void it("plans nothing for accepted verdicts", () => {
    assert.deepEqual(planCorrectionIssues({ verdicts: [ACCEPTED_3], openIssueTitles: [] }), []);
  });

  void it("plans one issue per refused verdict, body carrying the reason", () => {
    const planned = planCorrectionIssues({ verdicts: [REFUSED_1, REFUSED_2], openIssueTitles: [] });
    assert.equal(planned.length, 2);
    assert.equal(planned[0]?.title, "correction: refused daily test pr-100-1 (PR #100)");
    assert.match(planned[0]?.body ?? "", /pr-100-1/);
    assert.match(planned[0]?.body ?? "", /the copy reads wrong/);
    assert.match(planned[0]?.body ?? "", /2026-12-05T15:00:00\.000Z/);
    assert.equal(planned[1]?.title, "correction: refused daily test pr-100-2 (PR #100)");
  });

  void it("skips refused verdicts an open issue already tracks (idempotent)", () => {
    const planned = planCorrectionIssues({
      verdicts: [REFUSED_1, REFUSED_2],
      openIssueTitles: ["correction: refused daily test pr-100-1 (PR #100)"],
    });
    assert.deepEqual(planned.map((issue) => issue.title), ["correction: refused daily test pr-100-2 (PR #100)"]);
  });

  void it("builds a correction body naming the PR, test, verdict, reason and time", () => {
    const body = correctionIssueBody(REFUSED_1);
    assert.match(body, /PR #100/);
    assert.match(body, /refused/);
    assert.match(body, /the copy reads wrong/);
  });
});

void describe("review sync orchestration", () => {
  void it("opens only the untracked refused verdicts and reports measured counts", async () => {
    const created: CorrectionIssue[] = [];
    const result = await syncReviewVerdicts({
      fetchVerdicts: () => Promise.resolve([REFUSED_1, REFUSED_2, ACCEPTED_3]),
      listOpenIssueTitles: () => Promise.resolve(["correction: refused daily test pr-100-1 (PR #100)"]),
      createIssue: (issue) => {
        created.push(issue);
      },
    });
    assert.deepEqual(result, { refused: 2, alreadyTracked: 1, created: 1 });
    assert.deepEqual(created.map((issue) => issue.title), ["correction: refused daily test pr-100-2 (PR #100)"]);
  });

  void it("fails closed when the verdict read fails", async () => {
    await assert.rejects(
      syncReviewVerdicts({
        fetchVerdicts: () => Promise.reject(new Error("GET answered 500")),
        listOpenIssueTitles: () => Promise.resolve([]),
        createIssue: () => {},
      }),
      /GET answered 500/,
    );
  });
});

void describe("review sync against a real served store", () => {
  let server: Server;
  let baseUrl: ReviewSyncBaseUrl;
  let port: number;

  before(async () => {
    const store = createMemoryStore();
    server = createAppServer({
      routes: buildRouteTable({ ...testAuthDeps(), corpus: corpusFixture.catalog, dailyReviewEnabled: true }),
      context: { store },
      staticRoot: ".",
    });
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => {
        resolve();
      });
    });
    const address = server.address();
    assert.notEqual(address, null);
    assert.equal(typeof address, "object");
    // Justification: the server was just bound to a TCP port.
    port = (address as { port: number }).port;
    baseUrl = reviewSyncBaseUrl({ env: { REVIEW_SYNC_BASE_URL: `http://127.0.0.1:${port}` } });
    for (const body of [
      { test_id: "pr-100-1", pull_request: 100, verdict: "refused", reason: "the copy reads wrong" },
      { test_id: "pr-100-2", pull_request: 100, verdict: "refused", reason: "the panel is unreachable" },
      { test_id: "pr-100-3", pull_request: 100, verdict: "accepted" },
    ]) {
      const response = await fetch(`${baseUrl}/api/review-verdicts`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      assert.equal(response.status, 201);
    }
  });

  after(() => {
    corpusFixture.cleanup();
    server.close();
  });

  void it("reads the served verdicts and plans the untracked corrections", async () => {
    const served = await fetchServedVerdicts({ baseUrl });
    assert.deepEqual(
      served.map((entry) => entry.testId),
      ["pr-100-1", "pr-100-2", "pr-100-3"],
    );
    const created: CorrectionIssue[] = [];
    const result = await syncReviewVerdicts({
      fetchVerdicts: () => fetchServedVerdicts({ baseUrl }),
      listOpenIssueTitles: () => Promise.resolve(["correction: refused daily test pr-100-1 (PR #100)"]),
      createIssue: (issue) => {
        created.push(issue);
      },
    });
    assert.deepEqual(result, { refused: 2, alreadyTracked: 1, created: 1 });
    assert.deepEqual(created.map((issue) => issue.title), ["correction: refused daily test pr-100-2 (PR #100)"]);
    assert.match(created[0]?.body ?? "", /the panel is unreachable/);
  });

  void it("validates the sync base URL strictly", () => {
    assert.equal(reviewSyncBaseUrl({ env: {} }), DEFAULT_REVIEW_SYNC_BASE_URL);
    assert.equal(reviewSyncBaseUrl({ env: { REVIEW_SYNC_BASE_URL: "http://127.0.0.1:4173/" } }), "http://127.0.0.1:4173");
    assert.throws(() => reviewSyncBaseUrl({ env: { REVIEW_SYNC_BASE_URL: "ftp://x" } }));
    assert.throws(() => reviewSyncBaseUrl({ env: { REVIEW_SYNC_BASE_URL: "not a url" } }));
  });
});
