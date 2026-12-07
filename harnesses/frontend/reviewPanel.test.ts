import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { extractProposedTests, parseVerdictsPage, pendingProposedTests, proposedTestId, pullRequestNumber } from "../../src/models/reviewPanel.ts";

// Anchor tests of the review panel domain (issue 21): proposed tests
// are extracted from PR bodies, verdict pages are validated at the
// boundary, and pending = proposed minus decided.

void describe("review panel domain", () => {
  void it("extracts deduplicated, sorted proposed tests from a PR body", () => {
    const tests = extractProposedTests({
      pullRequest: 90,
      body: "## Proposed daily tests\n\n- pr-90-2: signed-in header\n- pr-90-1: anonymous 401\n- pr-90-1 again\nnot a test: pr-0-1 or pr-90-0",
    });
    assert.deepEqual(tests, [
      { testId: proposedTestId("pr-90-1"), pullRequest: pullRequestNumber(90) },
      { testId: proposedTestId("pr-90-2"), pullRequest: pullRequestNumber(90) },
    ]);
  });

  void it("validates the verdicts page payload at the boundary and maps wire to view", () => {
    assert.deepEqual(parseVerdictsPage({ verdicts: [] }), []);
    assert.deepEqual(
      parseVerdictsPage({
        verdicts: [{ test_id: "pr-90-1", pull_request: 90, verdict: "refused", reason: "flaky", decided_at: "2026-12-06T10:00:00.000Z" }],
      }),
      [{ testId: "pr-90-1", verdict: "refused", reason: "flaky", decidedAt: "2026-12-06T10:00:00.000Z" }],
    );
    assert.equal(parseVerdictsPage({ verdicts: [{ test_id: "pr-90-1", verdict: "maybe" }] }), undefined);
    // A stored record whose test_id violates the pattern is rejected,
    // never mapped through the branded constructor.
    assert.equal(
      parseVerdictsPage({ verdicts: [{ test_id: "bogus", pull_request: 90, verdict: "accepted", reason: null, decided_at: "2026-12-06T10:00:00.000Z" }] }),
      undefined,
    );
    assert.equal(
      parseVerdictsPage({ verdicts: [{ test_id: "pr-90-1", pull_request: -3, verdict: "accepted", reason: null, decided_at: "2026-12-06T10:00:00.000Z" }] }),
      undefined,
    );
    // ADR-0102: a refusal without a non-empty reason is rejected.
    assert.equal(
      parseVerdictsPage({ verdicts: [{ test_id: "pr-90-1", pull_request: 90, verdict: "refused", reason: null, decided_at: "2026-12-06T10:00:00.000Z" }] }),
      undefined,
    );
    assert.equal(
      parseVerdictsPage({ verdicts: [{ test_id: "pr-90-1", pull_request: 90, verdict: "refused", reason: "  ", decided_at: "2026-12-06T10:00:00.000Z" }] }),
      undefined,
    );
    assert.equal(parseVerdictsPage({}), undefined);
    assert.equal(parseVerdictsPage(null), undefined);
  });

  void it("pins the throwing brand validators", () => {
    assert.throws(() => proposedTestId("bogus"), /must match/);
    assert.throws(() => proposedTestId("pr-0-1"), /must match/);
    assert.equal(proposedTestId("pr-91-2"), "pr-91-2");
    assert.throws(() => pullRequestNumber(0), /positive integer/);
    assert.throws(() => pullRequestNumber(1.5), /positive integer/);
    assert.equal(pullRequestNumber(91), 91);
  });

  void it("property: only this PR's well-formed ids are extracted, whatever the body", () => {
    // Round-trip property over generated bodies: for any pull request
    // number and any body mixing well-formed and malformed ids of this
    // and other PRs, every extracted test id matches pr-<N>-<k> of this
    // PR and the result is deduplicated.
    let seed = 42;
    const random = (): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    for (let index = 0; index < 100; index += 1) {
      const pr = 1 + Math.floor(random() * 500);
      const parts: string[] = [];
      const count = Math.floor(random() * 8);
      for (let position = 0; position < count; position += 1) {
        const which = Math.floor(random() * 4);
        if (which === 0) parts.push(`pr-${pr}-${1 + Math.floor(random() * 5)}`);
        else if (which === 1) parts.push(`pr-${pr + 1}-${1 + Math.floor(random() * 5)}`);
        else if (which === 2) parts.push(`apr-${pr}-1`);
        else parts.push(`pr-0-${1 + Math.floor(random() * 5)}`);
      }
      const tests = extractProposedTests({ pullRequest: pr, body: parts.join(" ") });
      const seen = new Set<string>();
      for (const test of tests) {
        assert.match(test.testId, new RegExp(`^pr-${pr}-[1-9]`));
        assert.equal(seen.has(test.testId), false);
        seen.add(test.testId);
      }
    }
  });

  void it("computes pending as proposed minus decided", () => {
    const proposed = [
      { testId: proposedTestId("pr-90-1"), pullRequest: pullRequestNumber(90) },
      { testId: proposedTestId("pr-90-2"), pullRequest: pullRequestNumber(90) },
      { testId: proposedTestId("pr-91-1"), pullRequest: pullRequestNumber(91) },
    ];
    const verdicts = [{ testId: proposedTestId("pr-90-1"), verdict: "accepted" as const, reason: null, decidedAt: "2026-12-06T10:00:00.000Z" }];
    assert.deepEqual(pendingProposedTests(proposed, verdicts), [
      { testId: proposedTestId("pr-90-2"), pullRequest: pullRequestNumber(90) },
      { testId: proposedTestId("pr-91-1"), pullRequest: pullRequestNumber(91) },
    ]);
  });
});

// UI harness (issue 21): the real ReviewPanelView is loaded through
// Vite SSR and rendered statically in each state - anonymous gets the
// sign-in prompt, authenticated gets the pending list with accept and
// refuse controls and the recorded verdicts - in English and French.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import type { ViteDevServer } from "vite";
import { initI18n } from "../../src/infrastructure/i18n.ts";
import type { ResourceLoader } from "../../src/infrastructure/i18n.ts";
import { loadPendingTests } from "../../src/services/reviewPanel.ts";
import type { PullRequestsSource, VerdictsPort } from "../../src/services/reviewPanel.ts";
import type { AuthState } from "../../src/models/auth.ts";
import type { ProposedTest, VerdictRecordView } from "../../src/models/reviewPanel.ts";

interface ReviewPanelViewPropsShape {
  readonly auth: AuthState;
  readonly status: "loading" | "error" | "ready";
  readonly pending: readonly ProposedTest[];
  readonly recorded: readonly VerdictRecordView[];
  readonly onAccept: (test: ProposedTest) => void;
  readonly onRefuse: (test: ProposedTest, reason: string) => void;
}

type ReviewPanelViewComponent = (props: ReviewPanelViewPropsShape) => ReactElement;

function createDiskResourceLoader(): ResourceLoader {
  return {
    loadResource(options) {
      const path = `src/public${options.path}`;
      return Promise.resolve(JSON.parse(readFileSync(path, "utf8")) as unknown);
    },
  };
}

const PENDING: readonly ProposedTest[] = [
  { testId: proposedTestId("pr-91-1"), pullRequest: pullRequestNumber(91) },
  { testId: proposedTestId("pr-91-2"), pullRequest: pullRequestNumber(91) },
];
const RECORDED: readonly VerdictRecordView[] = [
  { testId: proposedTestId("pr-90-1"), verdict: "accepted", reason: null, decidedAt: "2026-12-06T10:00:00.000Z" },
];
const AUTHENTICATED: AuthState = { kind: "authenticated", subject: "reviewer", name: "Reviewer" };
const NOOP_ACCEPT = (): void => {};
const NOOP_REFUSE = (): void => {};

async function renderView(server: ViteDevServer, props: ReviewPanelViewPropsShape): Promise<string> {
  const module = (await server.ssrLoadModule(resolve("src/presentation/ReviewPanelView.tsx"))) as {
    ReviewPanelView: ReviewPanelViewComponent;
  };
  return renderToStaticMarkup(createElement(module.ReviewPanelView, props));
}

void describe("review panel view (UI)", () => {
  void it("hides the panel from anonymous visitors and lists pending tests when authenticated, in en and fr", async () => {
    const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
    try {
      const instance = await initI18n({ loader: createDiskResourceLoader() });
      const anonymous = await renderView(server, {
        auth: { kind: "anonymous" },
        status: "loading",
        pending: [],
        recorded: [],
        onAccept: NOOP_ACCEPT,
        onRefuse: NOOP_REFUSE,
      });
      assert.match(anonymous, /data-review-status="sign-in-required"/);
      assert.match(anonymous, /Sign in/);
      assert.doesNotMatch(anonymous, /review-pending-list/);

      const ready = await renderView(server, {
        auth: AUTHENTICATED,
        status: "ready",
        pending: PENDING,
        recorded: RECORDED,
        onAccept: NOOP_ACCEPT,
        onRefuse: NOOP_REFUSE,
      });
      assert.match(ready, /data-review-status="ready"/);
      assert.match(ready, /pr-91-1 \(PR #91\)/);
      assert.match(ready, /data-testid="review-accept-pr-91-1"/);
      assert.match(ready, /data-testid="review-refuse-pr-91-2"/);
      assert.match(ready, />Accept</);
      assert.match(ready, /data-testid="review-verdict-pr-90-1"/);

      await instance.changeLanguage("fr");
      const readyFr = await renderView(server, {
        auth: AUTHENTICATED,
        status: "ready",
        pending: PENDING,
        recorded: [],
        onAccept: NOOP_ACCEPT,
        onRefuse: NOOP_REFUSE,
      });
      assert.match(readyFr, /Accepter/);
      assert.match(readyFr, /Refuser/);
      const anonymousFr = await renderView(server, {
        auth: { kind: "anonymous" },
        status: "loading",
        pending: [],
        recorded: [],
        onAccept: NOOP_ACCEPT,
        onRefuse: NOOP_REFUSE,
      });
      assert.match(anonymousFr, /Se connecter/);
      await instance.changeLanguage("en");
    } finally {
      await server.close();
    }
  });
});

void describe("loadPendingTests service", () => {
  void it("loads open PRs, validates the verdicts page and computes pending", async () => {
    const source: PullRequestsSource = {
      listOpen: () =>
        Promise.resolve([
          { number: pullRequestNumber(91), body: "- pr-91-1: one\n- pr-91-2: two" },
          { number: pullRequestNumber(92), body: "- pr-92-1: three" },
        ]),
    };
    const verdicts: VerdictsPort = {
      listVerdicts: () =>
        Promise.resolve({
          verdicts: [{ test_id: "pr-91-1", pull_request: 91, verdict: "refused", reason: "flaky", decided_at: "2026-12-06T10:00:00.000Z" }],
          total: 1,
          limit: 200,
          offset: 0,
        }),
      recordVerdict: () => Promise.resolve({}),
    };
    const loaded = await loadPendingTests({ source, verdicts });
    assert.deepEqual(loaded.pending, [
      { testId: proposedTestId("pr-91-2"), pullRequest: pullRequestNumber(91) },
      { testId: proposedTestId("pr-92-1"), pullRequest: pullRequestNumber(92) },
    ]);
    assert.equal(loaded.recorded.length, 1);
  });

  void it("rejects a malformed verdicts payload with the typed error", async () => {
    const source: PullRequestsSource = { listOpen: () => Promise.resolve([]) };
    const verdicts: VerdictsPort = { listVerdicts: () => Promise.resolve({ nope: true }), recordVerdict: () => Promise.resolve({}) };
    await assert.rejects(loadPendingTests({ source, verdicts }), /does not match the domain type/);
  });
});
