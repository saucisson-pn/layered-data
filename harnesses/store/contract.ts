import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { InvalidStoreKeyError } from "../../server/models/errors.ts";
import { storeKey } from "../../server/models/store.ts";
import type { StoreKind } from "../../server/models/store.ts";
import type { StateStore } from "../../server/services/ports.ts";

// The StateStore contract suite. Every implementation of the contract
// runs it: the in-memory fallback today (memory.test.ts), the
// PostgreSQL implementation of issue 06 tomorrow. Each assertion fails
// on a behavior regression, not on a structure change.
export function registerStoreContractTests(
  factory: () => StateStore,
  expectedKind: StoreKind,
): void {
  void describe("StateStore contract", () => {
    void it("reports its implementation kind", () => {
      assert.equal(factory().kind, expectedKind);
    });

    void it("round-trips a structured value", () => {
      const store = factory();
      store.set(storeKey("review-verdicts/42"), { verdict: "accepted", by: "human" });
      assert.deepEqual(store.get(storeKey("review-verdicts/42")), {
        verdict: "accepted",
        by: "human",
      });
    });

    void it("returns undefined for a missing key", () => {
      assert.equal(factory().get(storeKey("missing/1")), undefined);
    });

    void it("overwrites an existing key", () => {
      const store = factory();
      store.set(storeKey("rate-limits/client-1"), 1);
      store.set(storeKey("rate-limits/client-1"), 2);
      assert.equal(store.get(storeKey("rate-limits/client-1")), 2);
    });

    void it("deletes a key and reports whether it existed", () => {
      const store = factory();
      store.set(storeKey("editor-sessions/abc"), { open: true });
      assert.equal(store.delete(storeKey("editor-sessions/abc")), true);
      assert.equal(store.delete(storeKey("editor-sessions/abc")), false);
    });

    void it("lists keys of one namespace only, sorted", () => {
      const store = factory();
      store.set(storeKey("layers/bottom"), 1);
      store.set(storeKey("layers/top"), 2);
      store.set(storeKey("verdicts/x"), 3);
      assert.deepEqual(store.keys("layers"), [storeKey("layers/bottom"), storeKey("layers/top")]);
    });

    void it("rejects malformed keys at construction", () => {
      assert.throws(() => storeKey("no-namespace"), InvalidStoreKeyError);
      assert.throws(() => storeKey("namespace/"), InvalidStoreKeyError);
      assert.throws(() => storeKey("namespace//double"), InvalidStoreKeyError);
      assert.throws(() => storeKey(""), InvalidStoreKeyError);
    });
  });
}
