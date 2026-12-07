import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { extractProposedTests, isVerdictsPage, pendingProposedTests } from "../../src/models/reviewPanel.ts";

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
      { testId: "pr-90-1", pullRequest: 90 },
      { testId: "pr-90-2", pullRequest: 90 },
    ]);
  });

  void it("validates the verdicts page payload at the boundary", () => {
    assert.equal(isVerdictsPage({ verdicts: [] }), true);
    assert.equal(
      isVerdictsPage({
        verdicts: [{ test_id: "pr-90-1", pull_request: 90, verdict: "refused", reason: "flaky", decided_at: "2026-12-06T10:00:00.000Z" }],
      }),
      true,
    );
    assert.equal(isVerdictsPage({ verdicts: [{ test_id: "pr-90-1", verdict: "maybe" }] }), false);
    assert.equal(isVerdictsPage({}), false);
    assert.equal(isVerdictsPage(null), false);
  });

  void it("computes pending as proposed minus decided", () => {
    const proposed = [
      { testId: "pr-90-1", pullRequest: 90 },
      { testId: "pr-90-2", pullRequest: 90 },
      { testId: "pr-91-1", pullRequest: 91 },
    ];
    const verdicts = [{ testId: "pr-90-1", verdict: "accepted" as const, reason: null, decidedAt: "2026-12-06T10:00:00.000Z" }];
    assert.deepEqual(pendingProposedTests(proposed, verdicts), [
      { testId: "pr-90-2", pullRequest: 90 },
      { testId: "pr-91-1", pullRequest: 91 },
    ]);
  });
});
