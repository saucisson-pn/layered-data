import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  dependentsOf,
  measureRepinImpact,
  observedLinesOf,
  repinSpace,
} from "../../src/domain/repin.ts";
import { LayerReference, PathReference } from "../../src/domain/addresses.ts";
import type { RawTree, RawValue } from "../../src/domain/addresses.ts";
import { asLayerName, asLayerPath } from "../../src/domain/identifiers.ts";
import { Space } from "../../src/domain/space.ts";

// Anchor tests of the re-pin harness (the re-pin item of the
// versioning milestone; the original's re-pin-harness issue over the
// original's versioning ADR): the re-pinned copy, the dependents of a
// pin, the measured observation of an assembly, and the per-dependent
// impact rows with the observational-inertness certification. Every
// assertion is exact: the module joined the kernel mutation group
// with this judge, so a survived mutant is an impact the harness
// stopped measuring.

/** One layer reference, pinned or bare, the one legal construction. */
function ref(layer: string, major: number | null = null): LayerReference {
  return new LayerReference({ layer: asLayerName(layer), major });
}

/** A tree whose root refines the given references. */
function refinesTree(entries: readonly LayerReference[]): RawTree {
  return { refines: [...entries] };
}

/** A space over raw trees: the assembly's shape, the layers named. */
function spaceOf(trees: Record<string, RawTree>): Space {
  return new Space(trees);
}

/** The refines entries of one layer of a space, as the raw tree holds them. */
function refinesOf(tree: RawTree | undefined): readonly RawValue[] {
  const entries = tree?.["refines"];
  return Array.isArray(entries) ? entries : [];
}

void describe("the re-pin harness (the re-pin item of the versioning milestone)", () => {
  void describe("repinSpace", () => {
    void it("re-pins every reference to the formalism and leaves other names untouched", () => {
      const space = spaceOf({
        a: refinesTree([ref("f", 1), ref("g", 1)]),
        f: {},
        g: {},
      });
      const repinned = repinSpace({ space, formalism: asLayerName("f"), targetMajor: 2 });
      const entries = refinesOf(repinned.layers["a"]);
      assert.ok(entries[0] instanceof LayerReference);
      assert.equal((entries[0] as LayerReference).major, 2);
      assert.ok(entries[1] instanceof LayerReference);
      assert.equal((entries[1] as LayerReference).layer, "g");
      assert.equal((entries[1] as LayerReference).major, 1);
    });

    void it("pins a bare reference to the target major", () => {
      const space = spaceOf({ a: refinesTree([ref("f")]), f: {} });
      const repinned = repinSpace({ space, formalism: asLayerName("f"), targetMajor: 3 });
      const entries = refinesOf(repinned.layers["a"]);
      assert.ok(entries[0] instanceof LayerReference);
      assert.equal((entries[0] as LayerReference).major, 3);
    });

    void it("re-pins path anchors, nested values included", () => {
      const space = spaceOf({
        a: {
          pair: new PathReference({ anchor: asLayerName("f"), path: asLayerPath(["x", "y"]), major: 1 }),
          list: [new PathReference({ anchor: asLayerName("f"), path: asLayerPath(["z"]), major: 1 })],
          other: new PathReference({ anchor: asLayerName("g"), path: asLayerPath(["z"]), major: 1 }),
        },
        f: {},
        g: {},
      });
      const repinned = repinSpace({ space, formalism: asLayerName("f"), targetMajor: 2 });
      const tree = repinned.layers["a"];
      assert.ok(tree !== undefined);
      const pair = tree["pair"];
      assert.ok(pair instanceof PathReference);
      assert.equal(pair.major, 2);
      const list = tree["list"];
      assert.ok(Array.isArray(list));
      const item = list[0];
      assert.ok(item instanceof PathReference);
      assert.equal(item.major, 2);
      const other = tree["other"];
      assert.ok(other instanceof PathReference);
      assert.equal(other.major, 1);
    });

    void it("never mutates the original space", () => {
      const space = spaceOf({ a: refinesTree([ref("f", 1)]), f: {} });
      repinSpace({ space, formalism: asLayerName("f"), targetMajor: 2 });
      const entries = refinesOf(space.layers["a"]);
      assert.ok(entries[0] instanceof LayerReference);
      assert.equal((entries[0] as LayerReference).major, 1);
    });
  });

  void describe("dependentsOf", () => {
    const diamond = spaceOf({
      f: {},
      a: refinesTree([ref("f", 1)]),
      b: refinesTree([ref("f", 2)]),
      c: refinesTree([ref("a"), ref("b")]),
      bare: refinesTree([ref("f")]),
      lonely: {},
    });

    void it("lists the layers whose closure carries the formalism at the pinned major", () => {
      assert.deepEqual(dependentsOf({ space: diamond, formalism: asLayerName("f"), fromMajor: 1 }), ["a", "c"]);
      assert.deepEqual(dependentsOf({ space: diamond, formalism: asLayerName("f"), fromMajor: 2 }), ["b", "c"]);
    });

    void it("answers nothing for a major nobody pins, and never lists the bare rider", () => {
      assert.deepEqual(dependentsOf({ space: diamond, formalism: asLayerName("f"), fromMajor: 7 }), []);
      assert.equal(dependentsOf({ space: diamond, formalism: asLayerName("f"), fromMajor: 1 }).includes(asLayerName("bare")), false);
    });
  });

  void describe("observedLinesOf", () => {
    void it("measures the first-wins observation of every closure address, re-rooted views included", () => {
      const space = spaceOf({
        f: { mark: 1, memo: "x", nested: { deep: true } },
        a: { refines: [ref("f")], mark: 2 },
        c: { refines: [ref("a")] },
      });
      assert.deepEqual(observedLinesOf({ space, layer: asLayerName("c") }), [
        '"c"!!"mark"!2',
        '"c"!!"memo"!"x"',
        '"c"!!"nested"!@c/nested',
        '"a"!!"mark"!2',
        '"a"!!"memo"!"x"',
        '"a"!!"nested"!@a/nested',
        '"f"!!"mark"!1',
        '"f"!!"memo"!"x"',
        '"f"!!"nested"!@f/nested',
        '"f"!"nested"!"deep"!true',
      ]);
    });

    void it("observes a reference value as its resolved target, a list-carried pin as data", () => {
      const space = spaceOf({
        f: { mark: 1 },
        p: {
          refines: [ref("f")],
          peer: ref("f", 3),
          list: [ref("f", 3), new PathReference({ anchor: asLayerName("f"), path: asLayerPath(["x"]), major: 3 })],
          pair: [{ inner: 1 }],
        },
      });
      assert.deepEqual(observedLinesOf({ space, layer: asLayerName("p") }), [
        '"p"!!"peer"!@f',
        '"p"!!"list"![@f@3,@f/x@3]',
        '"p"!!"pair"![{"inner":1}]',
        '"p"!!"mark"!1',
        '"f"!!"mark"!1',
      ]);
    });

    void it("observes a key nobody provides as null - the read's own answer", () => {
      const space = spaceOf({ f: { mark: null } });
      assert.deepEqual(observedLinesOf({ space, layer: asLayerName("f") }), [
        '"f"!!"mark"!null',
      ]);
    });
  });

  void describe("measureRepinImpact", () => {
    const diamond = spaceOf({
      f: { mark: 1, memo: "x" },
      a: refinesTree([ref("f", 1)]),
      b: refinesTree([ref("f", 2)]),
      c: refinesTree([ref("a"), ref("b")]),
      lonely: {},
    });

    void it("answers one row per dependent, with the displaced pins and the inertness verdict", () => {
      assert.deepEqual(measureRepinImpact({ space: diamond, formalism: asLayerName("f"), fromMajor: 1, toMajor: 2 }), [
        { dependent: "a", formalism: asLayerName("f"), fromMajor: 1, toMajor: 2, changedPins: 1, changedReads: 0, inert: true },
        { dependent: "c", formalism: asLayerName("f"), fromMajor: 1, toMajor: 2, changedPins: 1, changedReads: 0, inert: true },
      ]);
    });

    void it("re-pinning to the major a dependent already pins displaces no pin", () => {
      assert.deepEqual(measureRepinImpact({ space: diamond, formalism: asLayerName("f"), fromMajor: 2, toMajor: 2 }), [
        { dependent: "b", formalism: asLayerName("f"), fromMajor: 2, toMajor: 2, changedPins: 0, changedReads: 0, inert: true },
        { dependent: "c", formalism: asLayerName("f"), fromMajor: 2, toMajor: 2, changedPins: 0, changedReads: 0, inert: true },
      ]);
    });

    void it("counts the added observation lines of a target tree that adds a key", () => {
      const impacts = measureRepinImpact({
        space: diamond,
        formalism: asLayerName("f"),
        fromMajor: 1,
        toMajor: 2,
        targetTree: { mark: 1, memo: "x", extra: true },
      });
      assert.deepEqual(impacts, [
        { dependent: "a", formalism: asLayerName("f"), fromMajor: 1, toMajor: 2, changedPins: 1, changedReads: 2, inert: false },
        { dependent: "c", formalism: asLayerName("f"), fromMajor: 1, toMajor: 2, changedPins: 1, changedReads: 4, inert: false },
      ]);
    });

    void it("counts the removed observation lines of a target tree that drops a key", () => {
      const impacts = measureRepinImpact({
        space: diamond,
        formalism: asLayerName("f"),
        fromMajor: 1,
        toMajor: 2,
        targetTree: { memo: "x" },
      });
      assert.deepEqual(impacts, [
        { dependent: "a", formalism: asLayerName("f"), fromMajor: 1, toMajor: 2, changedPins: 1, changedReads: 2, inert: false },
        { dependent: "c", formalism: asLayerName("f"), fromMajor: 1, toMajor: 2, changedPins: 1, changedReads: 4, inert: false },
      ]);
    });

    void it("measures a pin carried in data as an observation - the label is displayed data", () => {
      const space = spaceOf({
        h: { mark: 7 },
        d: { refines: [ref("h", 1)], list: [ref("h", 1)] },
      });
      assert.deepEqual(measureRepinImpact({ space, formalism: asLayerName("h"), fromMajor: 1, toMajor: 2 }), [
        { dependent: "d", formalism: asLayerName("h"), fromMajor: 1, toMajor: 2, changedPins: 1, changedReads: 2, inert: false },
      ]);
    });

    void it("never mutates the measured space", () => {
      measureRepinImpact({ space: diamond, formalism: asLayerName("f"), fromMajor: 1, toMajor: 2 });
      const entries = refinesOf(diamond.layers["a"]);
      assert.ok(entries[0] instanceof LayerReference);
      assert.equal((entries[0] as LayerReference).major, 1);
    });
  });
});
