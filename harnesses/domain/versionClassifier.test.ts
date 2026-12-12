import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  VERSION_LEVELS,
  classifyVersionDiff,
  isPureAddition,
  isPureValueAddition,
  rawTreesEqual,
  rawValuesEqual,
} from "../../src/domain/versionClassifier.ts";
import { LayerReference, PathReference } from "../../src/domain/addresses.ts";
import { asLayerName, asLayerPath } from "../../src/domain/identifiers.ts";

// Anchor tests of the workshop version classifier (issue 33, ADR-0108
// draft rule 1): the level is computed from the structural diff,
// never declared. Every branch is pinned - the classifier is
// safety-critical and carries its own mutation gate
// (harnesses/mutation), so these assertions are the judge: a mutant
// that survives them is a version number the workshop got wrong.

/** The anchor of the path references. */
const ANCHOR = asLayerName("hypergraph");

/** One two-segment path, composed the one legal way. */
const PATH = asLayerPath(["nodes", "answer"]);

/** A path reference with a pinned major, the `@anchor@2` shape. */
function pinnedPathReference(): PathReference {
  return new PathReference({ anchor: ANCHOR, path: PATH, major: 2 });
}

/** An unpinned path reference, the bare `@anchor/...` shape. */
function barePathReference(): PathReference {
  return new PathReference({ anchor: ANCHOR, path: PATH });
}

void describe("the workshop version classifier (issue 33)", () => {
  void describe("rawValuesEqual", () => {
    void it("equals identical scalars, unequal different ones", () => {
      assert.ok(rawValuesEqual({ first: "answer", second: "answer" }));
      assert.ok(rawValuesEqual({ first: 42, second: 42 }));
      assert.ok(rawValuesEqual({ first: true, second: true }));
      assert.ok(rawValuesEqual({ first: null, second: null }));
      assert.equal(rawValuesEqual({ first: "answer", second: "other" }), false);
      assert.equal(rawValuesEqual({ first: 42, second: 43 }), false);
      assert.equal(rawValuesEqual({ first: true, second: false }), false);
      assert.equal(rawValuesEqual({ first: null, second: false }), false);
      assert.equal(rawValuesEqual({ first: "1", second: 1 }), false);
    });

    void it("compares arrays element by element in order", () => {
      assert.ok(rawValuesEqual({ first: ["a", "b"], second: ["a", "b"] }));
      assert.equal(rawValuesEqual({ first: ["b", "a"], second: ["a", "b"] }), false);
      assert.equal(rawValuesEqual({ first: ["a"], second: ["a", "b"] }), false);
      assert.equal(rawValuesEqual({ first: ["a", "b"], second: ["a"] }), false);
    });

    void it("compares path references by anchor, path and pinned major", () => {
      assert.ok(rawValuesEqual({ first: pinnedPathReference(), second: pinnedPathReference() }));
      assert.equal(rawValuesEqual({ first: pinnedPathReference(), second: barePathReference() }), false);
      const otherMajor = new PathReference({ anchor: ANCHOR, path: PATH, major: 3 });
      assert.equal(rawValuesEqual({ first: pinnedPathReference(), second: otherMajor }), false);
      const otherPath = new PathReference({ anchor: ANCHOR, path: asLayerPath(["nodes", "other"]) });
      assert.equal(rawValuesEqual({ first: barePathReference(), second: otherPath }), false);
      const otherAnchor = new PathReference({ anchor: asLayerName("other"), path: PATH });
      assert.equal(rawValuesEqual({ first: barePathReference(), second: otherAnchor }), false);
    });

    void it("compares layer references by layer and pinned major", () => {
      const first = new LayerReference({ layer: ANCHOR, major: 2 });
      assert.ok(rawValuesEqual({ first, second: new LayerReference({ layer: ANCHOR, major: 2 }) }));
      assert.equal(rawValuesEqual({ first, second: new LayerReference({ layer: ANCHOR, major: 3 }) }), false);
      assert.equal(rawValuesEqual({ first, second: new LayerReference({ layer: ANCHOR }) }), false);
      assert.equal(rawValuesEqual({ first, second: new LayerReference({ layer: asLayerName("other"), major: 2 }) }), false);
    });

    void it("never equals values of different kinds", () => {
      assert.equal(rawValuesEqual({ first: pinnedPathReference(), second: { anchor: "x" } }), false);
      assert.equal(rawValuesEqual({ first: ["a"], second: { 0: "a" } }), false);
      assert.equal(rawValuesEqual({ first: "answer", second: { answer: "answer" } }), false);
    });
  });

  void describe("rawTreesEqual", () => {
    void it("equals trees with the same keys in the same order and equal values", () => {
      assert.ok(rawTreesEqual({ first: { a: 1, b: 2 }, second: { a: 1, b: 2 } }));
      assert.ok(rawTreesEqual({ first: { a: { deep: [1, 2] } }, second: { a: { deep: [1, 2] } } }));
    });

    void it("is order-sensitive: reordered keys are unequal", () => {
      assert.equal(rawTreesEqual({ first: { a: 1, b: 2 }, second: { b: 2, a: 1 } }), false);
    });

    void it("refuses added, removed and modified keys", () => {
      assert.equal(rawTreesEqual({ first: { a: 1 }, second: { a: 1, b: 2 } }), false);
      assert.equal(rawTreesEqual({ first: { a: 1, b: 2 }, second: { a: 1 } }), false);
      assert.equal(rawTreesEqual({ first: { a: 1 }, second: { a: 2 } }), false);
      assert.equal(rawTreesEqual({ first: {}, second: { a: 1 } }), false);
    });
  });

  void describe("isPureValueAddition", () => {
    void it("accepts equality and appended list items, refuses the rest", () => {
      assert.ok(isPureValueAddition({ previous: ["a"], next: ["a"] }));
      assert.ok(isPureValueAddition({ previous: ["a"], next: ["a", "b"] }));
      assert.equal(isPureValueAddition({ previous: ["a", "b"], next: ["a"] }), false);
      assert.equal(isPureValueAddition({ previous: ["a"], next: ["b", "a"] }), false);
      assert.equal(isPureValueAddition({ previous: "a", next: ["a"] }), false);
      assert.equal(isPureValueAddition({ previous: ["a"], next: "a" }), false);
    });

    void it("accepts a pure-addition dictionary, refuses a modified one", () => {
      assert.ok(isPureValueAddition({ previous: { a: 1 }, next: { a: 1, b: 2 } }));
      assert.equal(isPureValueAddition({ previous: { a: 1 }, next: { a: 2 } }), false);
    });
  });

  void describe("isPureAddition", () => {
    void it("accepts added keys at any position", () => {
      assert.ok(isPureAddition({ previous: { a: 1 }, next: { a: 1, b: 2 } }));
      assert.ok(isPureAddition({ previous: { b: 2 }, next: { a: 1, b: 2 } }));
      assert.ok(isPureAddition({ previous: { a: 1, c: 3 }, next: { a: 1, b: 2, c: 3 } }));
    });

    void it("refuses a removed key", () => {
      assert.equal(isPureAddition({ previous: { a: 1, b: 2 }, next: { a: 1 } }), false);
    });

    void it("refuses a displaced existing key, the first-provider rule", () => {
      assert.equal(isPureAddition({ previous: { a: 1, b: 2 }, next: { b: 2, a: 1 } }), false);
    });

    void it("refuses a modified value, deep", () => {
      assert.equal(isPureAddition({ previous: { a: { deep: 1 } }, next: { a: { deep: 2 } } }), false);
      assert.equal(isPureAddition({ previous: { a: ["x"] }, next: { a: ["y"] } }), false);
    });

    void it("accepts an appended alias - the ordered-prefix rule of the refines list", () => {
      assert.ok(isPureAddition({ previous: { refines: ["@hypergraph", "@petri"] }, next: { refines: ["@hypergraph", "@petri", "@color"] } }));
      assert.equal(isPureAddition({ previous: { refines: ["@petri", "@hypergraph"] }, next: { refines: ["@hypergraph", "@petri"] } }), false);
    });
  });

  void describe("classifyVersionDiff", () => {
    void it("answers PATCH on identical trees, the empty pair included", () => {
      assert.equal(classifyVersionDiff({ previous: { a: 1 }, next: { a: 1 } }), "PATCH");
      assert.equal(classifyVersionDiff({ previous: {}, next: {} }), "PATCH");
    });

    void it("answers MINOR on pure additions - new keys at any position, appended aliases", () => {
      assert.equal(classifyVersionDiff({ previous: { a: 1 }, next: { a: 1, b: 2 } }), "MINOR");
      assert.equal(classifyVersionDiff({ previous: {}, next: { a: 1 } }), "MINOR");
      assert.equal(
        classifyVersionDiff({ previous: { refines: ["@a"] }, next: { refines: ["@a", "@b"] } }),
        "MINOR",
      );
    });

    void it("answers MAJOR on removals, modifications and displacements", () => {
      assert.equal(classifyVersionDiff({ previous: { a: 1, b: 2 }, next: { a: 1 } }), "MAJOR");
      assert.equal(classifyVersionDiff({ previous: { a: 1 }, next: { a: 2 } }), "MAJOR");
      assert.equal(classifyVersionDiff({ previous: { a: 1, b: 2 }, next: { b: 2, a: 1 } }), "MAJOR");
      assert.equal(classifyVersionDiff({ previous: { a: { deep: 1 } }, next: { a: { deep: 2 } } }), "MAJOR");
      assert.equal(classifyVersionDiff({ previous: { a: 1 }, next: {} }), "MAJOR");
    });

    void it("answers MAJOR when a pinned reference moves major", () => {
      const previous = { dep: new LayerReference({ layer: ANCHOR, major: 1 }) };
      const next = { dep: new LayerReference({ layer: ANCHOR, major: 2 }) };
      assert.equal(classifyVersionDiff({ previous, next }), "MAJOR");
    });

    void it("exposes exactly the three levels in assignment order", () => {
      assert.deepEqual(VERSION_LEVELS, ["PATCH", "MINOR", "MAJOR"]);
    });
  });
});
