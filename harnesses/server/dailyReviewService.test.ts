import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { InvalidReviewVerdictError, VerdictAlreadyRecordedError } from "../../server/models/errors.ts";
import { dailyTestId, isoTimestamp, parseReviewVerdictInput } from "../../server/models/dailyReview.ts";
import { storeKey } from "../../server/models/store.ts";
import { getVerdict, listVerdicts, recordVerdict } from "../../server/services/dailyReview.ts";
import { createMemoryStore } from "../../server/infrastructure/store/memory.ts";

// Anchor tests of the store-backed verdict service over the in-memory
// StateStore: record/get/list, the append-only duplicate rejection, and
// the loud failure on a corrupt stored record. The same service runs
// over the PostgreSQL store of issue 06 without change.

const DECIDED_AT = isoTimestamp("2026-12-05T15:00:00.000Z");

function refusedInput(testId: string) {
  return parseReviewVerdictInput({
    test_id: testId,
    pull_request: Number.parseInt(testId.split("-")[1] ?? "0", 10),
    verdict: "refused",
    reason: "copy reads wrong on the deployed daily",
  });
}

void describe("daily review verdict service", () => {
  void it("records and reads back one verdict through the store", async () => {
    const store = createMemoryStore();
    const input = refusedInput("pr-110-1");
    const verdict = await recordVerdict({ store, input, decidedAt: DECIDED_AT });
    assert.equal(verdict.testId, "pr-110-1");
    assert.equal(verdict.verdict, "refused");
    assert.deepEqual(await getVerdict({ store, testId: dailyTestId("pr-110-1") }), verdict);
    assert.equal(await getVerdict({ store, testId: dailyTestId("pr-110-2") }), undefined);
  });

  void it("stores the record under the review-verdicts namespace only", async () => {
    const store = createMemoryStore();
    await recordVerdict({ store, input: refusedInput("pr-110-1"), decidedAt: DECIDED_AT });
    await store.set({ key: storeKey("layers/bottom"), value: 1 });
    assert.deepEqual((await listVerdicts({ store })).map((verdict) => verdict.testId), ["pr-110-1"]);
  });

  void it("rejects a second verdict for the same proposed test (append-only)", async () => {
    const store = createMemoryStore();
    await recordVerdict({ store, input: refusedInput("pr-110-1"), decidedAt: DECIDED_AT });
    await assert.rejects(
      () =>
        recordVerdict({
          store,
          input: parseReviewVerdictInput({
            test_id: "pr-110-1",
            pull_request: 110,
            verdict: "accepted",
          }),
          decidedAt: DECIDED_AT,
        }),
      VerdictAlreadyRecordedError,
    );
    // The first record is untouched.
    assert.equal((await getVerdict({ store, testId: dailyTestId("pr-110-1") }))?.verdict, "refused");
  });

  void it("lists verdicts sorted by store key", async () => {
    const store = createMemoryStore();
    await recordVerdict({ store, input: refusedInput("pr-110-2"), decidedAt: DECIDED_AT });
    await recordVerdict({
      store,
      input: parseReviewVerdictInput({ test_id: "pr-110-1", pull_request: 110, verdict: "accepted" }),
      decidedAt: DECIDED_AT,
    });
    assert.deepEqual(
      (await listVerdicts({ store })).map((verdict) => verdict.testId),
      ["pr-110-1", "pr-110-2"],
    );
  });

  void it("fails loudly on a corrupt stored record instead of skipping it", async () => {
    const store = createMemoryStore();
    await recordVerdict({ store, input: refusedInput("pr-110-1"), decidedAt: DECIDED_AT });
    await store.set({ key: storeKey("review-verdicts/pr-110-9"), value: { schema_version: 99 } });
    await assert.rejects(() => listVerdicts({ store }), InvalidReviewVerdictError);
  });

  void it("stores the serialized record in the store itself, not in service state", async () => {
    const store = createMemoryStore();
    await recordVerdict({ store, input: refusedInput("pr-110-1"), decidedAt: DECIDED_AT });
    // A restart over a durable store (issue 06) reads exactly this entry.
    assert.deepEqual(await store.get(storeKey("review-verdicts/pr-110-1")), {
      schema_version: 1,
      test_id: "pr-110-1",
      pull_request: 110,
      verdict: "refused",
      reason: "copy reads wrong on the deployed daily",
      decided_at: "2026-12-05T15:00:00.000Z",
    });
  });
});
