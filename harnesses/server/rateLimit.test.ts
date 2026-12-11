import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createMemoryStore } from "../../server/infrastructure/store/memory.ts";
import { RATE_LIMITS_NAMESPACE, createRateLimiter } from "../../server/services/rateLimit.ts";
import { storeKey, storeNamespaceOf } from "../../server/models/store.ts";
import type { StoreKey } from "../../server/models/store.ts";

// Service tests of the per-identity rate limiter (issue 25) over the
// in-memory store: one budget per (identity, scope), the fixed window
// rollover with the previous-window cleanup, the reported remaining
// budget and retry delay, and the loud failure on a corrupt counter
// cell. The wire behavior (429 + Retry-After) is pinned in
// harnesses/http/rateLimit.test.ts.

void describe("rate limiter service", () => {
  void it("keeps one budget per identity and scope", async () => {
    const store = createMemoryStore();
    const limiter = createRateLimiter({ store, limit: 2, windowSeconds: 60, now: () => 1000 });
    assert.equal((await limiter.consume({ subject: "alice", scope: "review-verdicts" })).allowed, true);
    assert.equal((await limiter.consume({ subject: "alice", scope: "review-verdicts" })).allowed, true);
    assert.equal((await limiter.consume({ subject: "alice", scope: "review-verdicts" })).allowed, false);
    // A second identity has its own budget on the same scope.
    assert.equal((await limiter.consume({ subject: "bob", scope: "review-verdicts" })).allowed, true);
    // The same identity has a separate budget on another scope.
    assert.equal((await limiter.consume({ subject: "alice", scope: "other-route" })).allowed, true);
    assert.equal((await limiter.consume({ subject: "alice", scope: "other-route" })).allowed, true);
    assert.equal((await limiter.consume({ subject: "alice", scope: "other-route" })).allowed, false);
  });

  void it("reports the remaining budget and the window retry delay", async () => {
    const store = createMemoryStore();
    const limiter = createRateLimiter({ store, limit: 2, windowSeconds: 60, now: () => 1010 });
    const first = await limiter.consume({ subject: "alice", scope: "review-verdicts" });
    assert.deepEqual({ allowed: first.allowed, remaining: first.remaining, retryAfterSeconds: first.retryAfterSeconds }, { allowed: true, remaining: 1, retryAfterSeconds: 10 });
    const second = await limiter.consume({ subject: "alice", scope: "review-verdicts" });
    assert.deepEqual({ allowed: second.allowed, remaining: second.remaining }, { allowed: true, remaining: 0 });
    const third = await limiter.consume({ subject: "alice", scope: "review-verdicts" });
    assert.deepEqual({ allowed: third.allowed, remaining: third.remaining, retryAfterSeconds: third.retryAfterSeconds }, { allowed: false, remaining: 0, retryAfterSeconds: 10 });
  });

  void it("rolls the fixed window over and deletes the previous window's counter", async () => {
    const store = createMemoryStore();
    let clock = 1000;
    const limiter = createRateLimiter({ store, limit: 1, windowSeconds: 60, now: () => clock });
    assert.equal((await limiter.consume({ subject: "alice", scope: "review-verdicts" })).allowed, true);
    assert.equal((await limiter.consume({ subject: "alice", scope: "review-verdicts" })).allowed, false);
    clock = 1061;
    const afterRollover = await limiter.consume({ subject: "alice", scope: "review-verdicts" });
    assert.equal(afterRollover.allowed, true);
    assert.equal(afterRollover.retryAfterSeconds, 19);
    // The first request of the new window dropped the old counter: one
    // identity keeps at most one row per scope while active.
    assert.deepEqual(await store.keys(storeNamespaceOf(RATE_LIMITS_NAMESPACE)), [
      storeKey("rate-limits/review-verdicts-0061006c006900630065-17"),
    ]);
    assert.equal(await store.get(storeKey("rate-limits/review-verdicts-0061006c006900630065-16")), undefined);
  });

  void it("fails loudly on a corrupt counter cell instead of coercing it", async () => {
    const store = createMemoryStore();
    const limiter = createRateLimiter({ store, limit: 2, windowSeconds: 60, now: () => 1000 });
    await limiter.consume({ subject: "alice", scope: "review-verdicts" });
    const keys = await store.keys(storeNamespaceOf(RATE_LIMITS_NAMESPACE));
    assert.equal(keys.length, 1);
    const counterKey = keys[0];
    assert.notEqual(counterKey, undefined);
    // Justification: the notEqual assertion above rules out undefined.
    await store.set({ key: counterKey as StoreKey, value: "not-a-number" });
    await assert.rejects(() => limiter.consume({ subject: "alice", scope: "review-verdicts" }));
  });
});
