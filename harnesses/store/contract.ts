import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { InvalidStoreKeyError } from "../../server/models/errors.ts";
import { namespaceOf, storeKey, storeNamespaceOf } from "../../server/models/store.ts";
import type { StoreKind } from "../../server/models/store.ts";
import type { StateStore } from "../../server/services/ports.ts";

// The StateStore contract suite. Every implementation of the contract
// runs it: the in-memory fallback today (memory.test.ts), the
// PostgreSQL implementation of issue 06 tomorrow. Each assertion fails
// on a behavior regression, not on a structure change.

/** Registers the contract suite for one StateStore implementation. */
export function registerStoreContractTests(options: {
  readonly factory: () => StateStore;
  readonly expectedKind: StoreKind;
}): void {
  const { factory, expectedKind } = options;
  void describe("StateStore contract", () => {
    void it("reports its implementation kind", () => {
      assert.equal(factory().kind, expectedKind);
    });

    void it("round-trips a structured value", () => {
      const store = factory();
      store.set({ key: storeKey("review-verdicts/42"), value: { verdict: "accepted", by: "human" } });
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
      store.set({ key: storeKey("rate-limits/client-1"), value: 1 });
      store.set({ key: storeKey("rate-limits/client-1"), value: 2 });
      assert.equal(store.get(storeKey("rate-limits/client-1")), 2);
    });

    void it("deletes a key and reports whether it existed", () => {
      const store = factory();
      store.set({ key: storeKey("editor-sessions/abc"), value: { open: true } });
      assert.equal(store.delete(storeKey("editor-sessions/abc")), true);
      assert.equal(store.delete(storeKey("editor-sessions/abc")), false);
    });

    void it("lists keys of one namespace only, sorted", () => {
      const store = factory();
      store.set({ key: storeKey("layers/bottom"), value: 1 });
      store.set({ key: storeKey("layers/top"), value: 2 });
      store.set({ key: storeKey("verdicts/x"), value: 3 });
      assert.deepEqual(store.keys(storeNamespaceOf("layers")), [
        storeKey("layers/bottom"),
        storeKey("layers/top"),
      ]);
    });

    void it("extracts the namespace half of a key", () => {
      assert.equal(namespaceOf(storeKey("layers/bottom")), "layers");
    });

    void it("rejects malformed keys at construction", () => {
      assert.throws(() => storeKey("no-namespace"), InvalidStoreKeyError);
      assert.throws(() => storeKey("namespace/"), InvalidStoreKeyError);
      assert.throws(() => storeKey("namespace//double"), InvalidStoreKeyError);
      assert.throws(() => storeKey(""), InvalidStoreKeyError);
      assert.throws(() => storeNamespaceOf("has/slash"), InvalidStoreKeyError);
    });
  });
}
