import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  canonicalDumpOf,
  closureMajorCycles,
  closureNodeLabel,
  conflictPathsInClosure,
  detectDrift,
  detectVersionConflicts,
  dumpFingerprintOf,
  layerClosurePaths,
  measuredFingerprintsOf,
} from "../../src/domain/versioning.ts";
import { LayerReference, PathReference } from "../../src/domain/addresses.ts";
import { asLayerName, asLayerPath } from "../../src/domain/identifiers.ts";
import { Space } from "../../src/domain/space.ts";
import type { RawTree } from "../../src/domain/addresses.ts";

// Anchor tests of the assembly policing (issue 34, ADR-0108 draft
// rules 3 to 5; original issues #150 to #152): the closure walk that
// carries the pinned majors, the diamond rule with both diamond
// paths, the acyclicity of the major graph, the dump measurement the
// certification fingerprints, and the drift comparison. Every
// assertion is exact: the module joined the kernel mutation group
// with this judge, so a survived mutant is a diamond the assembly
// stopped refusing.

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

void describe("the assembly policing of the versioning policy (issue 34)", () => {
  void describe("closureNodeLabel", () => {
    void it("labels a bare node by its name alone, a pinned node by name and major", () => {
      assert.equal(closureNodeLabel({ name: "f", major: null }), "f");
      assert.equal(closureNodeLabel({ name: "f", major: 2 }), "f@2");
    });
  });

  void describe("layerClosurePaths", () => {
    void it("walks the transitive LRef closure with the carried majors and label paths", () => {
      const space = spaceOf({
        c: refinesTree([ref("a"), ref("b")]),
        a: refinesTree([ref("f", 1)]),
        b: refinesTree([ref("f", 2)]),
        f: {},
      });
      const closure = layerClosurePaths({ space, layer: asLayerName("c") });
      assert.deepEqual(closure, [
        { name: "c", major: null, path: ["c"] },
        { name: "a", major: null, path: ["c", "a"] },
        { name: "f", major: 1, path: ["c", "a", "f@1"] },
        { name: "b", major: null, path: ["c", "b"] },
        { name: "f", major: 2, path: ["c", "b", "f@2"] },
      ]);
    });

    void it("deduplicates on the name and major pair, never on the name alone", () => {
      const space = spaceOf({
        c: refinesTree([ref("a"), ref("b")]),
        a: refinesTree([ref("f", 1)]),
        b: refinesTree([ref("f", 1)]),
        f: {},
      });
      const closure = layerClosurePaths({ space, layer: asLayerName("c") });
      const fEntries = closure.filter((entry) => entry.name === "f");
      assert.equal(fEntries.length, 1);
      assert.deepEqual(fEntries[0]?.path, ["c", "a", "f@1"]);
    });

    void it("stops at a layer the space does not hold - the walk judges what is assembled", () => {
      const space = spaceOf({ c: refinesTree([ref("vanished", 3)]) });
      const closure = layerClosurePaths({ space, layer: asLayerName("c") });
      assert.deepEqual(closure, [
        { name: "c", major: null, path: ["c"] },
        { name: "vanished", major: 3, path: ["c", "vanished@3"] },
      ]);
    });
  });

  void describe("conflictPathsInClosure", () => {
    void it("refuses the divergent-major diamond with both diamond paths", () => {
      const space = spaceOf({
        c: refinesTree([ref("a"), ref("b")]),
        a: refinesTree([ref("f", 1)]),
        b: refinesTree([ref("f", 2)]),
        f: {},
      });
      const conflicts = conflictPathsInClosure({ space, layer: asLayerName("c") });
      assert.deepEqual(conflicts, [
        {
          formalism: "f",
          majors: [1, 2],
          paths: [
            ["c", "a", "f@1"],
            ["c", "b", "f@2"],
          ],
        },
      ]);
    });

    void it("accepts the same-major diamond - minor divergence never conflicts", () => {
      const space = spaceOf({
        c: refinesTree([ref("a"), ref("b")]),
        a: refinesTree([ref("f", 1)]),
        b: refinesTree([ref("f", 1)]),
        f: {},
      });
      assert.deepEqual(conflictPathsInClosure({ space, layer: asLayerName("c") }), []);
    });

    void it("accepts the unpinned reference - the bare name rides the major boundary", () => {
      const space = spaceOf({
        c: refinesTree([ref("a"), ref("b")]),
        a: refinesTree([ref("f")]),
        b: refinesTree([ref("f", 2)]),
        f: {},
      });
      assert.deepEqual(conflictPathsInClosure({ space, layer: asLayerName("c") }), []);
    });

    void it("sorts three divergent majors ascending", () => {
      const space = spaceOf({
        c: refinesTree([ref("a"), ref("b"), ref("d")]),
        a: refinesTree([ref("f", 3)]),
        b: refinesTree([ref("f", 1)]),
        d: refinesTree([ref("f", 2)]),
        f: {},
      });
      const conflicts = conflictPathsInClosure({ space, layer: asLayerName("c") });
      assert.deepEqual(conflicts[0]?.majors, [1, 2, 3]);
      assert.equal(conflicts.length, 1);
    });
  });

  void describe("detectVersionConflicts", () => {
    void it("reports a conflict met through several hosts once, with the first host's paths", () => {
      const space = spaceOf({
        c: refinesTree([ref("a"), ref("b")]),
        e: refinesTree([ref("a"), ref("b")]),
        a: refinesTree([ref("f", 1)]),
        b: refinesTree([ref("f", 2)]),
        f: {},
      });
      const conflicts = detectVersionConflicts({ space });
      assert.equal(conflicts.length, 1);
      assert.equal(conflicts[0]?.formalism, "f");
      assert.deepEqual(conflicts[0]?.majors, [1, 2]);
    });

    void it("answers nothing for an assembly without divergent majors", () => {
      const space = spaceOf({
        a: refinesTree([ref("f", 1)]),
        f: {},
      });
      assert.deepEqual(detectVersionConflicts({ space }), []);
    });
  });

  void describe("closureMajorCycles", () => {
    void it("refuses the pinned cycle with the label chain, first node repeated at the end", () => {
      const space = spaceOf({
        a: refinesTree([ref("b", 2)]),
        b: refinesTree([ref("a", 1)]),
      });
      const cycles = closureMajorCycles({ space, layer: asLayerName("a") });
      assert.deepEqual(cycles, [{ path: ["b@2", "a@1", "b@2"] }]);
    });

    void it("refuses the plain LRef cycle - the null-pin instance of the same graph", () => {
      const space = spaceOf({
        a: refinesTree([ref("b")]),
        b: refinesTree([ref("a")]),
      });
      const cycles = closureMajorCycles({ space, layer: asLayerName("a") });
      assert.deepEqual(cycles, [{ path: ["a", "b", "a"] }]);
    });

    void it("reports a cycle once whatever node the walk entered it by", () => {
      const space = spaceOf({
        a: refinesTree([ref("b", 2)]),
        b: refinesTree([ref("a", 1)]),
      });
      const first = closureMajorCycles({ space, layer: asLayerName("a") });
      const second = closureMajorCycles({ space, layer: asLayerName("b") });
      assert.equal(first.length, 1);
      assert.equal(second.length, 1);
    });

    void it("answers nothing for an acyclic major graph", () => {
      const space = spaceOf({
        c: refinesTree([ref("a"), ref("b")]),
        a: refinesTree([ref("f", 1)]),
        b: refinesTree([ref("f", 1)]),
        f: {},
      });
      assert.deepEqual(closureMajorCycles({ space, layer: asLayerName("c") }), []);
    });
  });

  void describe("canonicalDumpOf and dumpFingerprintOf", () => {
    void it("dumps identical trees identically - the fingerprint is a pure function of the tree", () => {
      const first: RawTree = { refines: [ref("f", 1)], answer: 42 };
      const second: RawTree = { refines: [ref("f", 1)], answer: 42 };
      assert.equal(canonicalDumpOf({ tree: first }), canonicalDumpOf({ tree: second }));
      assert.equal(dumpFingerprintOf({ tree: first }), dumpFingerprintOf({ tree: second }));
    });

    void it("renders references with their pins and lists in order - the semantic order survives", () => {
      const tree: RawTree = {
        refines: [ref("f", 2), ref("g")],
        point: new PathReference({ anchor: asLayerName("f"), path: asLayerPath(["nodes", "answer"]), major: 3 }),
      };
      const dump = canonicalDumpOf({ tree });
      assert.ok(dump.includes("@f@2"), dump);
      assert.ok(dump.includes("@g"), dump);
      assert.ok(!dump.includes("@g@"), dump);
      assert.ok(dump.includes("@f/nodes/answer@3"), dump);
      assert.ok(dump.indexOf("@f@2") < dump.indexOf("@g"), dump);
    });

    void it("dumps a reordered tree differently - the declaration order is semantic", () => {
      const first: RawTree = { a: 1, b: 2 };
      const second: RawTree = { b: 2, a: 1 };
      assert.notEqual(canonicalDumpOf({ tree: first }), canonicalDumpOf({ tree: second }));
      assert.notEqual(dumpFingerprintOf({ tree: first }), dumpFingerprintOf({ tree: second }));
    });

    void it("fingerprints a changed value, a displaced key and a removed key differently", () => {
      const base: RawTree = { a: 1, nested: { b: [1, 2, 3], c: null } };
      const changed: RawTree = { a: 2, nested: { b: [1, 2, 3], c: null } };
      const displaced: RawTree = { nested: { b: [1, 2, 3], c: null }, a: 1 };
      const removed: RawTree = { a: 1, nested: { b: [1, 2, 3] } };
      const baseFingerprint = dumpFingerprintOf({ tree: base });
      assert.notEqual(dumpFingerprintOf({ tree: changed }), baseFingerprint);
      assert.notEqual(dumpFingerprintOf({ tree: displaced }), baseFingerprint);
      assert.notEqual(dumpFingerprintOf({ tree: removed }), baseFingerprint);
    });

    void it("emits the 64-bit hexadecimal shape the version record stores", () => {
      const fingerprint = dumpFingerprintOf({ tree: { a: 1 } });
      assert.match(fingerprint, /^[0-9a-f]{16}$/);
    });

    void it("pins the exact fingerprint of a fixed tree - the hash constants are the measuring stick", () => {
      // The measured value of this exact tree at the introducing head:
      // a change of the offset basis, the prime or the mask is a
      // different fingerprint for every record already stamped, and
      // this literal is the mutant that cannot survive.
      assert.equal(dumpFingerprintOf({ tree: { a: 1, b: [1, 2], c: null, d: "x", e: false } }), "1904ca2be81fc754");
      assert.equal(dumpFingerprintOf({ tree: {} }), "08f44b07b5901a25");
    });
  });

  void describe("measuredFingerprintsOf", () => {
    void it("measures every named layer of the assembly, skipping the absent ones", () => {
      const space = spaceOf({ f: { a: 1 }, g: { b: 2 } });
      const measured = measuredFingerprintsOf({ space, layers: [asLayerName("f"), asLayerName("g"), asLayerName("vanished")] });
      assert.deepEqual(Object.keys(measured), ["f", "g"]);
      assert.equal(measured["f"], dumpFingerprintOf({ tree: { a: 1 } }));
      assert.equal(measured["g"], dumpFingerprintOf({ tree: { b: 2 } }));
    });
  });

  void describe("detectDrift", () => {
    void it("drifts the dependency whose measured fingerprint moved, with both fingerprints", () => {
      const drifts = detectDrift({
        certified: { petri: "fp-aaa", graph: "fp-ggg" },
        measured: { petri: "fp-bbb", graph: "fp-ggg" },
        assembly: asLayerName("host"),
      });
      assert.deepEqual(drifts, [
        { assembly: "host", dependency: "petri", previousFingerprint: "fp-aaa", currentFingerprint: "fp-bbb" },
      ]);
    });

    void it("answers nothing when every certified fingerprint still matches", () => {
      const drifts = detectDrift({
        certified: { petri: "fp-aaa" },
        measured: { petri: "fp-aaa" },
        assembly: asLayerName("host"),
      });
      assert.deepEqual(drifts, []);
    });

    void it("answers nothing for a dependency the assembly no longer measures - gone is not changed", () => {
      const drifts = detectDrift({
        certified: { petri: "fp-aaa" },
        measured: { graph: "fp-ggg" },
        assembly: asLayerName("host"),
      });
      assert.deepEqual(drifts, []);
    });

    void it("walks the certified order - several drifts, deterministically", () => {
      const drifts = detectDrift({
        certified: { petri: "fp-a", graph: "fp-b", tree: "fp-c" },
        measured: { petri: "fp-a", graph: "fp-x", tree: "fp-y" },
        assembly: asLayerName("host"),
      });
      assert.deepEqual(drifts.map((drift) => drift.dependency), ["graph", "tree"]);
    });
  });
});
