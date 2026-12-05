import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { InvalidReviewVerdictError } from "../../server/models/errors.ts";
import type { JsonValue } from "../../server/models/json.ts";
import { namespaceOf } from "../../server/models/store.ts";
import {
  REVIEW_VERDICTS_NAMESPACE,
  REVIEW_VERDICT_SCHEMA_VERSION,
  buildReviewVerdict,
  dailyTestId,
  isoTimestamp,
  parseReviewVerdictInput,
  parseReviewVerdictRecord,
  pullRequestNumber,
  reviewVerdictFromJson,
  reviewVerdictToJson,
  verdictStoreKey,
} from "../../server/models/dailyReview.ts";
import type { ReviewVerdictInput } from "../../server/models/dailyReview.ts";

// Anchor and property tests of the verdict record contract: the
// boundary validators, the refusal reason rule, the loud rejection of
// unknown schema versions, the store key helpers, and the JSON
// round-trip property over generated inputs.

// Deterministic pseudo-random generator (LCG), so the property is reproducible.
const LCG_MULTIPLIER = 1103515245;
const LCG_INCREMENT = 12345;
const LCG_MODULUS = 2147483648;
const PROPERTY_ITERATIONS = 200;

/** Deterministic pseudo-random generator (LCG) seeded with the given value. */
function makeRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * LCG_MULTIPLIER + LCG_INCREMENT) % LCG_MODULUS;
    return state / LCG_MODULUS;
  };
}

/** Narrows a JsonValue to its object variant, asserting the shape. */
function asRecord(value: JsonValue): Record<string, JsonValue> {
  assert.equal(typeof value, "object");
  assert.notEqual(value, null);
  assert.equal(Array.isArray(value), false);
  // Justification: the assertions above narrow the union to the object member.
  return value as Record<string, JsonValue>;
}

void describe("verdict record contract", () => {
  void it("validates proposed test identifiers", () => {
    assert.equal(dailyTestId("pr-12-3"), "pr-12-3");
    assert.equal(dailyTestId("pr-108-1"), "pr-108-1");
    for (const bad of ["12-3", "pr-0-1", "pr-12-0", "PR-12-3", "pr-12-3-x", "pr--1", ""]) {
      assert.throws(() => dailyTestId(bad), InvalidReviewVerdictError);
    }
  });

  void it("validates pull request numbers and timestamps", () => {
    assert.equal(pullRequestNumber(1), 1);
    for (const bad of [0, -3, 1.5, Number.NaN]) {
      assert.throws(() => pullRequestNumber(bad), InvalidReviewVerdictError);
    }
    assert.equal(isoTimestamp("2026-12-05T15:00:00.000Z"), "2026-12-05T15:00:00.000Z");
    for (const bad of ["2026-12-05", "2026-12-05T15:00:00Z", "not-a-time", "2026-13-40T99:00:00.000Z"]) {
      assert.throws(() => isoTimestamp(bad), InvalidReviewVerdictError);
    }
  });

  void it("parses a valid refused input with its reason", () => {
    const input = parseReviewVerdictInput({
      test_id: "pr-110-1",
      pull_request: 110,
      verdict: "refused",
      reason: "the button is misaligned on the deployed daily",
    });
    assert.deepEqual(input, {
      testId: "pr-110-1",
      pullRequest: 110,
      verdict: "refused",
      reason: "the button is misaligned on the deployed daily",
    });
  });

  void it("parses a valid accepted input with and without a reason", () => {
    assert.deepEqual(
      parseReviewVerdictInput({ test_id: "pr-110-2", pull_request: 110, verdict: "accepted" }),
      { testId: "pr-110-2", pullRequest: 110, verdict: "accepted" },
    );
    assert.deepEqual(
      parseReviewVerdictInput({ test_id: "pr-110-3", pull_request: 110, verdict: "accepted", reason: null }),
      { testId: "pr-110-3", pullRequest: 110, verdict: "accepted", reason: null },
    );
  });

  void it("rejects malformed inputs with the violated rule named", () => {
    const valid = { test_id: "pr-110-1", pull_request: 110, verdict: "refused", reason: "copy reads wrong" };
    assert.throws(() => parseReviewVerdictInput("nope"), InvalidReviewVerdictError);
    assert.throws(() => parseReviewVerdictInput(null), InvalidReviewVerdictError);
    assert.throws(() => parseReviewVerdictInput([valid]), InvalidReviewVerdictError);
    assert.throws(() => parseReviewVerdictInput({ ...valid, test_id: "110-1" }), InvalidReviewVerdictError);
    assert.throws(() => parseReviewVerdictInput({ ...valid, pull_request: "110" }), InvalidReviewVerdictError);
    assert.throws(() => parseReviewVerdictInput({ ...valid, verdict: "maybe" }), InvalidReviewVerdictError);
    assert.throws(() => parseReviewVerdictInput({ ...valid, reason: 42 }), InvalidReviewVerdictError);
    // A refusal without a reason is the one forbidden shape.
    assert.throws(
      () => parseReviewVerdictInput({ test_id: "pr-110-1", pull_request: 110, verdict: "refused" }),
      (error: unknown) => error instanceof InvalidReviewVerdictError && error.violation.includes("reason"),
    );
    assert.throws(() => parseReviewVerdictInput({ ...valid, reason: "   " }), InvalidReviewVerdictError);
    assert.throws(() => parseReviewVerdictInput({ ...valid, reason: null }), InvalidReviewVerdictError);
  });

  void it("stamps schema version and timestamp on the stored record", () => {
    const input: ReviewVerdictInput = {
      testId: dailyTestId("pr-110-1"),
      pullRequest: pullRequestNumber(110),
      verdict: "accepted",
    };
    const verdict = buildReviewVerdict({ input, decidedAt: isoTimestamp("2026-12-05T15:00:00.000Z") });
    assert.equal(verdict.schemaVersion, REVIEW_VERDICT_SCHEMA_VERSION);
    assert.equal(verdict.reason, null);
    assert.equal(verdict.decidedAt, "2026-12-05T15:00:00.000Z");
  });

  void it("serializes to the snake_case wire shape", () => {
    const verdict = buildReviewVerdict({
      input: parseReviewVerdictInput({
        test_id: "pr-110-1",
        pull_request: 110,
        verdict: "refused",
        reason: "copy reads wrong",
      }),
      decidedAt: isoTimestamp("2026-12-05T15:00:00.000Z"),
    });
    assert.deepEqual(reviewVerdictToJson(verdict), {
      schema_version: 1,
      test_id: "pr-110-1",
      pull_request: 110,
      verdict: "refused",
      reason: "copy reads wrong",
      decided_at: "2026-12-05T15:00:00.000Z",
    });
  });

  void it("rejects stored records with an unknown schema_version loudly", () => {
    const verdict = buildReviewVerdict({
      input: parseReviewVerdictInput({ test_id: "pr-110-1", pull_request: 110, verdict: "accepted" }),
      decidedAt: isoTimestamp("2026-12-05T15:00:00.000Z"),
    });
    const json = asRecord(reviewVerdictToJson(verdict));
    assert.throws(
      () => reviewVerdictFromJson({ ...json, schema_version: 2 }),
      (error: unknown) => error instanceof InvalidReviewVerdictError && error.violation.includes("schema_version"),
    );
    assert.throws(() => parseReviewVerdictRecord("nope"), InvalidReviewVerdictError);
    assert.throws(
      () => reviewVerdictFromJson({ ...json, decided_at: "yesterday" }),
      InvalidReviewVerdictError,
    );
  });

  void it("keys verdict records under the review-verdicts namespace", () => {
    const key = verdictStoreKey(dailyTestId("pr-110-1"));
    assert.equal(key, "review-verdicts/pr-110-1");
    assert.equal(namespaceOf(key), REVIEW_VERDICTS_NAMESPACE);
  });

  void it("property: the JSON round-trip is lossless for generated verdicts", () => {
    const random = makeRandom(7);
    const REASONS = ["copy reads wrong", "contrast too low", "layout shifts", "a"];
    for (let index = 0; index < PROPERTY_ITERATIONS; index += 1) {
      const pullRequest = 1 + Math.floor(random() * 500);
      const testIndex = 1 + Math.floor(random() * 9);
      const verdictKind = random() < 0.5 ? "accepted" : "refused";
      const reason = REASONS[Math.floor(random() * REASONS.length)] ?? "a";
      const input = parseReviewVerdictInput({
        test_id: `pr-${pullRequest}-${testIndex}`,
        pull_request: pullRequest,
        verdict: verdictKind,
        reason,
      });
      const verdict = buildReviewVerdict({ input, decidedAt: isoTimestamp(new Date(0).toISOString()) });
      assert.deepEqual(reviewVerdictFromJson(reviewVerdictToJson(verdict)), verdict);
    }
  });
});
