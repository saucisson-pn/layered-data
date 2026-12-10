import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fact, renderMessage } from "../../src/domain/messages.ts";
import { AddressView, isDictionary, LayerReference, PathReference } from "../../src/domain/addresses.ts";
import { isSpecialKey } from "../../src/domain/specialKeys.ts";
import { asLayerName, asLayerPath, asPathSegment, flatAddressKey } from "../../src/domain/identifiers.ts";

// Property tier: generated segments that carry the separator characters
// (| / \u0001 \u0002) must never make two distinct addresses alias to one
// flat key. Deterministic pseudo-random generator (linear congruential),
// so the property is reproducible.
const RANDOM_MULTIPLIER = 1103515245;
const RANDOM_INCREMENT = 12345;
const RANDOM_MODULUS = 2147483648;
const PROPERTY_ITERATIONS = 200;
const PROPERTY_SEED = 13;
const MAX_SEGMENT_LENGTH = 6;
const MAX_PATH_SEGMENTS = 3;

/** Deterministic pseudo-random generator (linear congruential) seeded with the given value. */
function makeRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * RANDOM_MULTIPLIER + RANDOM_INCREMENT) % RANDOM_MODULUS;
    return state / RANDOM_MODULUS;
  };
}

// The alphabet deliberately contains the separator characters the flat
// keys use: the encoding must escape them.
const SEGMENT_ALPHABET = "ab01/|\u0001\u0002";

function randomSegment({ random }: { random: () => number }): string {
  const length = 1 + Math.floor(random() * MAX_SEGMENT_LENGTH);
  let segment = "";
  for (let index = 0; index < length; index += 1) {
    segment += SEGMENT_ALPHABET[Math.floor(random() * SEGMENT_ALPHABET.length)];
  }
  return segment;
}

void describe("substrate", () => {
  void it("fact builds a fact", () => {
    assert.deepEqual(fact({ code: "c" }), { code: "c" });
  });
  void it("renderMessage renders a known code with its parameters", () => {
    const rendered = renderMessage({ message: fact({ code: "tab-in-indentation", parameters: { line: 7 } }) });
    assert.equal(rendered, "l.7: tab refused - indentation counts in spaces");
  });
  void it("renderMessage falls back on English when a code carries no French template", () => {
    const rendered = renderMessage({
      message: fact({ code: "tab-in-indentation", parameters: { line: 7 } }),
      language: "fr",
    });
    assert.equal(rendered, "l.7: tab refused - indentation counts in spaces");
  });
  void it("renderMessage falls back on unknown codes", () => {
    assert.equal(renderMessage({ message: fact({ code: "unknown" }) }), "unknown");
  });
  void it("isDictionary narrows", () => {
    assert.ok(isDictionary({}));
    assert.ok(!isDictionary([]));
    assert.ok(!isDictionary(new PathReference({ anchor: asLayerName("a"), path: asLayerPath([]) })));
    assert.ok(!isDictionary(new LayerReference({ layer: asLayerName("a") })));
    assert.ok(!isDictionary(new AddressView({ layer: asLayerName("a"), path: asLayerPath([]) })));
  });
  void it("isSpecialKey recognizes the closed set", () => {
    assert.ok(isSpecialKey("refines"));
    assert.ok(!isSpecialKey("name"));
  });
  void it("flatAddressKey escapes separators so keys cannot alias", () => {
    const key = flatAddressKey({ layer: asLayerName("l"), path: [asPathSegment("a|b"), asPathSegment("c")] });
    const other = flatAddressKey({ layer: asLayerName("l"), path: [asPathSegment("a"), asPathSegment("b|c")] });
    assert.notEqual(key, other);
    assert.ok(!key.includes("a|b"));
  });
  void it("property: generated separator-bearing addresses never alias to one flat key", () => {
    const random = makeRandom(PROPERTY_SEED);
    const keyOwners = new Map<string, string>();
    for (let index = 0; index < PROPERTY_ITERATIONS; index += 1) {
      const layer = randomSegment({ random });
      const path = Array.from({ length: Math.floor(random() * MAX_PATH_SEGMENTS) }, () => randomSegment({ random }));
      const address = JSON.stringify([layer, path]);
      const key = flatAddressKey({ layer: asLayerName(layer), path: asLayerPath(path) });
      const previousOwner = keyOwners.get(key);
      assert.ok(
        previousOwner === undefined || previousOwner === address,
        `two distinct addresses alias to the flat key ${JSON.stringify(key)}`,
      );
      keyOwners.set(key, address);
    }
  });
});
