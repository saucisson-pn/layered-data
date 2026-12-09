import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { completeLanguage, type CompletionSpace } from "../../src/domain/language/completion.ts";
import { asLayerName } from "../../src/domain/identifiers.ts";

// Anchor tests of the completion: total on every text, the four
// contexts detected on the text before the cursor.

const space: CompletionSpace = {
  keys: ({ layer, path }) =>
    path.length === 0
      ? layer === asLayerName("base") || layer === asLayerName("mine")
        ? ["alpha", "beta"]
        : []
      : path.join("/") === "alpha"
        ? ["one", "two"]
        : [],
};

const source = ["layer mine refines @ba", "  expect al", "  member = 1", "la"].join("\n");

const labelsAt = ({ line, character }: { line: number; character: number }): string[] =>
  completeLanguage({
    source,
    line,
    character,
    space,
    layerNames: [asLayerName("base")],
  }).map((suggestion) => suggestion.label);


// Property tier: completion is total - arbitrary sources and cursors
// come back as plain data, never as exceptions. Deterministic
// pseudo-random generator (linear congruential), so the property is
// reproducible.
const RANDOM_MULTIPLIER = 1103515245;
const RANDOM_INCREMENT = 12345;
const RANDOM_MODULUS = 2147483648;
const PROPERTY_ITERATIONS = 200;
const PROPERTY_SEED = 53;
const MAX_SOURCE_LENGTH = 60;

/** Deterministic pseudo-random generator (linear congruential) seeded with the given value. */
function makeRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * RANDOM_MULTIPLIER + RANDOM_INCREMENT) % RANDOM_MODULUS;
    return state / RANDOM_MODULUS;
  };
}

const SOURCE_ALPHABET = "ab@/[]=,.\"fn()!?\t\n 0123456789-<> layerxpect";

void describe("completion", () => {
  void it("after @, proposes the layer names in scope", () => {
    assert.deepEqual(labelsAt({ line: 1, character: 25 }), ["base"]);
  });
  void it("after expect, proposes the keys of the current layer at the typed path", () => {
    assert.deepEqual(labelsAt({ line: 2, character: 11 }), ["alpha"]);
  });
  void it("after @layer/, proposes the path segments from the space", () => {
    const labels = completeLanguage({
      source: "layer mine\n  x = @base/al",
      line: 2,
      character: 14,
      space,
      layerNames: [],
    }).map((suggestion) => suggestion.label);
    assert.deepEqual(labels, ["alpha"]);
  });
  void it("at the margin, proposes the layer act; deeper, the block acts", () => {
    assert.deepEqual(labelsAt({ line: 4, character: 2 }), ["layer"]);
    assert.ok(labelsAt({ line: 3, character: 2 }).includes("override"));
  });
  void it("after refines or then, proposes the layer names again", () => {
    assert.deepEqual(labelsAt({ line: 1, character: 21 }), ["base"]);
    const thenLabels = completeLanguage({
      source: "layer mine refines @base then @b",
      line: 1,
      character: 36,
      space,
      layerNames: [asLayerName("base")],
    }).map((suggestion) => suggestion.label);
    assert.deepEqual(thenLabels, ["base"]);
    const thenNoAt = completeLanguage({
      source: "layer mine refines @base then b",
      line: 1,
      character: 35,
      space,
      layerNames: [asLayerName("base")],
    }).map((suggestion) => suggestion.label);
    assert.deepEqual(thenNoAt, ["base"]);
  });
  void it("after @layer/, degrades to nothing when the space is null", () => {
    const labels = completeLanguage({
      source: "layer mine\n  x = @base/al",
      line: 2,
      character: 14,
      space: null,
      layerNames: [],
    }).map((suggestion) => suggestion.label);
    assert.deepEqual(labels, []);
  });
  void it("after expect with a null space, proposes nothing", () => {
    const labels = completeLanguage({
      source: "layer mine\n  expect al",
      line: 2,
      character: 11,
      space: null,
      layerNames: [],
    }).map((suggestion) => suggestion.label);
    assert.deepEqual(labels, []);
  });
  void it("after refines without @, still proposes the layer names", () => {
    const labels = completeLanguage({
      source: "layer mine refines ba",
      line: 1,
      character: 22,
      space,
      layerNames: [asLayerName("base")],
    }).map((suggestion) => suggestion.label);
    assert.deepEqual(labels, ["base"]);
  });
  void it("property: arbitrary sources and cursors come back as plain data, never throw", () => {
    const random = makeRandom(PROPERTY_SEED);
    for (let index = 0; index < PROPERTY_ITERATIONS; index += 1) {
      const length = Math.floor(random() * MAX_SOURCE_LENGTH);
      let source = "";
      for (let position = 0; position < length; position += 1) {
        source += SOURCE_ALPHABET.charAt(Math.floor(random() * SOURCE_ALPHABET.length));
      }
      const line = 1 + Math.floor(random() * 5);
      const character = Math.floor(random() * 40);
      const suggestions = completeLanguage({ source, line, character, space, layerNames: [asLayerName("base")] });
      assert.ok(Array.isArray(suggestions));
      for (const suggestion of suggestions) {
        assert.equal(typeof suggestion.label, "string");
        assert.ok(["act", "layer", "key"].includes(suggestion.kind));
      }
    }
  });
  void it("reads the keys at a deeper path and filters the internal note and guard keys", () => {
    const deepSpace: CompletionSpace = {
      keys: ({ path }) => (path.join("/") === "alpha" ? ["one", "two", "__note:secret", "__when:guarded"] : []),
    };
    const labels = completeLanguage({
      source: "layer mine\n  x = @base/alpha/o",
      line: 2,
      character: 19,
      space: deepSpace,
      layerNames: [],
    }).map((suggestion) => suggestion.label);
    assert.deepEqual(labels, ["one"]);
  });
  void it("never throws on a reference starting with a slash (@/)", () => {
    const suggestions = completeLanguage({
      source: "layer mine\n  x = @/al",
      line: 2,
      character: 11,
      space,
      layerNames: [asLayerName("base")],
    });
    assert.ok(Array.isArray(suggestions));
  });
  void it("degrades to acts and layer names when the space is null", () => {
    const labels = completeLanguage({
      source: "layer mine refines @ba",
      line: 1,
      character: 25,
      space: null,
      layerNames: [asLayerName("base")],
    }).map((suggestion) => suggestion.label);
    assert.deepEqual(labels, ["base"]);
  });
});
