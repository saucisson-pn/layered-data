import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { InvalidStoreKeyError } from "../../server/models/errors.ts";
import { identifierOf, namespaceOf, storeKey, storeNamespaceOf } from "../../server/models/store.ts";
import type { StoreKind } from "../../server/models/store.ts";
import type { StateStore } from "../../server/services/ports.ts";

// The StateStore contract suite. Every implementation of the contract
// runs it: the in-memory fallback (memory.test.ts) and the PostgreSQL
// implementation (postgresql.test.ts, skipped with a documented reason
// when no DATABASE_URL is set). The factory may be async: the
// PostgreSQL implementation connects and migrates before it can
// serve. Each assertion fails on a behavior regression, not on a
// structure change.

// Deterministic pseudo-random generator (LCG), so the properties are reproducible.
const LCG_MULTIPLIER = 1103515245;
const LCG_INCREMENT = 12345;
const LCG_MODULUS = 2147483648;
const PROPERTY_ITERATIONS = 200;
const SEGMENT_MAX_LENGTH = 12;

/** Deterministic pseudo-random generator (LCG) seeded with the given value. */
function makeRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * LCG_MULTIPLIER + LCG_INCREMENT) % LCG_MODULUS;
    return state / LCG_MODULUS;
  };
}

const SEGMENT_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789-";

function randomSegment(random: () => number): string {
  const length = 1 + Math.floor(random() * SEGMENT_MAX_LENGTH);
  let segment = "";
  for (let index = 0; index < length; index += 1) {
    segment += SEGMENT_ALPHABET[Math.floor(random() * SEGMENT_ALPHABET.length)];
  }
  return segment;
}

/** Registers the contract suite for one StateStore implementation. */
export function registerStoreContractTests(options: {
  readonly factory: () => StateStore | Promise<StateStore>;
  readonly expectedKind: StoreKind;
}): void {
  const { factory, expectedKind } = options;
  void describe("StateStore contract", () => {
    void it("reports its implementation kind", async () => {
      assert.equal((await factory()).kind, expectedKind);
    });

    void it("round-trips a structured value", async () => {
      const store = await factory();
      await store.set({ key: storeKey("review-verdicts/42"), value: { verdict: "accepted", by: "human" } });
      assert.deepEqual(await store.get(storeKey("review-verdicts/42")), {
        verdict: "accepted",
        by: "human",
      });
    });

    void it("returns undefined for a missing key", async () => {
      assert.equal(await (await factory()).get(storeKey("missing/1")), undefined);
    });

    void it("overwrites an existing key", async () => {
      const store = await factory();
      await store.set({ key: storeKey("rate-limits/client-1"), value: 1 });
      await store.set({ key: storeKey("rate-limits/client-1"), value: 2 });
      assert.equal(await store.get(storeKey("rate-limits/client-1")), 2);
    });

    void it("setIfAbsent writes once and reports the contention atomically", async () => {
      const store = await factory();
      const key = storeKey("review-verdicts/pr-1-1");
      assert.equal(await store.setIfAbsent({ key, value: { verdict: "accepted" } }), true);
      assert.equal(await store.setIfAbsent({ key, value: { verdict: "refused" } }), false);
      assert.deepEqual(await store.get(key), { verdict: "accepted" });
    });

    void it("increment counts from an absent key and from an existing counter", async () => {
      const store = await factory();
      const key = storeKey("rate-limits/api-1");
      assert.equal(await store.increment({ key, delta: 1 }), 1);
      assert.equal(await store.increment({ key, delta: 1 }), 2);
      assert.equal(await store.increment({ key, delta: 3 }), 5);
      assert.equal(await store.get(key), 5);
    });

    void it("increment rejects a non-numeric stored value loudly", async () => {
      const store = await factory();
      await store.set({ key: storeKey("rate-limits/bad"), value: "not-a-number" });
      await assert.rejects(() => store.increment({ key: storeKey("rate-limits/bad"), delta: 1 }));
    });

    void it("deletes a key and reports whether it existed", async () => {
      const store = await factory();
      await store.set({ key: storeKey("editor-sessions/abc"), value: { open: true } });
      assert.equal(await store.delete(storeKey("editor-sessions/abc")), true);
      assert.equal(await store.delete(storeKey("editor-sessions/abc")), false);
    });

    void it("lists keys of one namespace only, sorted", async () => {
      const store = await factory();
      await store.set({ key: storeKey("layers/bottom"), value: 1 });
      await store.set({ key: storeKey("layers/top"), value: 2 });
      await store.set({ key: storeKey("verdicts/x"), value: 3 });
      assert.deepEqual(await store.keys(storeNamespaceOf("layers")), [
        storeKey("layers/bottom"),
        storeKey("layers/top"),
      ]);
    });

    void it("rejects malformed keys at construction", () => {
      assert.throws(() => storeKey("no-namespace"), InvalidStoreKeyError);
      assert.throws(() => storeKey("namespace/"), InvalidStoreKeyError);
      assert.throws(() => storeKey("namespace//double"), InvalidStoreKeyError);
      assert.throws(() => storeKey(""), InvalidStoreKeyError);
      assert.throws(() => storeNamespaceOf("has/slash"), InvalidStoreKeyError);
    });

    void it("property: namespaceOf/identifierOf round-trip for generated keys", () => {
      const random = makeRandom(99);
      for (let index = 0; index < PROPERTY_ITERATIONS; index += 1) {
        const namespace = randomSegment(random);
        const identifier = randomSegment(random);
        const key = storeKey(`${namespace}/${identifier}`);
        assert.equal(namespaceOf(key), namespace);
        assert.equal(identifierOf(key), identifier);
        assert.equal(storeKey(`${namespaceOf(key)}/${identifierOf(key)}`), key);
      }
    });
  });
}
