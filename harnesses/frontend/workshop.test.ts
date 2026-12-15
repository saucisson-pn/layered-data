import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AddressView, LayerReference } from "../../src/domain/addresses.ts";
import type { RawTree, RawValue } from "../../src/domain/addresses.ts";
import { asLayerName, asLayerPath } from "../../src/domain/identifiers.ts";
import { asFormalismName, type FormalismName } from "../../src/domain/formalismNames.ts";
import { asSourceText } from "../../src/domain/language/parser.ts";
import {
  addressLabelOf,
  assembleWorkshopSpace,
  closureOf,
  refinementChainOf,
  scanOf,
  valueLabelOf,
  visibleKeyRowsOf,
} from "../../src/models/workshopReads.ts";

// Anchor tests of the workshop's read model (item 39, original
// #200, #239): the panels never touch the Space directly - every
// row they render is measured here. The fixtures are raw trees, the
// kernel's own shape; the loader service is tested over a stub
// source, its waits bounded by contract, its failures kept visible.

/** Builds one tree the compiler's own way: a dictionary of raw values. */
function tree(entries: Record<string, RawValue>): RawTree {
  return entries;
}

/** A synthetic workshop space: inheritance, transparency, views and a chain. */
function syntheticTrees(): Readonly<Record<string, RawTree>> {
  return {
    base: tree({ color: "red", size: 3, nested: tree({ x: 1 }), transparentKey: null }),
    child: tree({ refines: [new LayerReference({ layer: asLayerName("base") })], size: 7 }),
    transparentChild: tree({ refines: [new LayerReference({ layer: asLayerName("base") })], color: null }),
    chainA: tree({ refines: [new LayerReference({ layer: asLayerName("chainB") })] }),
    chainB: tree({ refines: [new LayerReference({ layer: asLayerName("chainC") })] }),
    chainC: tree({}),
  };
}

void describe("the workshop read model (item 39)", () => {
  void it("lists the visible keys in closure order, the special keys never surfacing", () => {
    const assembled = assembleWorkshopSpace({ builtinTrees: syntheticTrees(), builtinSources: {}, userLayers: [] });
    const rows = visibleKeyRowsOf({ space: assembled.space, address: { layer: asLayerName("child"), path: [] } });
    // The child's own keys first, then the base's - refines never surfaces.
    assert.deepEqual(
      rows.map((row) => row.key),
      ["size", "color", "nested", "transparentKey"],
    );
  });

  void it("measures the first-wins winner of every key", () => {
    const assembled = assembleWorkshopSpace({ builtinTrees: syntheticTrees(), builtinSources: {}, userLayers: [] });
    const rows = visibleKeyRowsOf({ space: assembled.space, address: { layer: asLayerName("child"), path: [] } });
    const byKey = new Map(rows.map((row) => [row.key, row]));
    // size: the child provides 7 - the winner is the child itself.
    assert.equal(byKey.get("size")?.label, "7");
    assert.deepEqual(byKey.get("size")?.winner, { layer: asLayerName("child"), path: [] });
    // color: only the base provides it.
    assert.equal(byKey.get("color")?.label, '"red"');
    assert.deepEqual(byKey.get("color")?.winner, { layer: asLayerName("base"), path: [] });
    // transparentKey is declared null everywhere: absent, no winner.
    assert.equal(byKey.get("transparentKey")?.kind, "absent");
    assert.equal(byKey.get("transparentKey")?.winner, null);
    // nested opens a view of the reading layer.
    assert.equal(byKey.get("nested")?.kind, "view");
    assert.deepEqual(byKey.get("nested")?.target, { layer: asLayerName("child"), path: ["nested"] });
  });

  void it("reads through a transparent declaration to the provider (first-wins)", () => {
    const assembled = assembleWorkshopSpace({ builtinTrees: syntheticTrees(), builtinSources: {}, userLayers: [] });
    const rows = visibleKeyRowsOf({ space: assembled.space, address: { layer: asLayerName("transparentChild"), path: [] } });
    const color = rows.find((row) => row.key === "color");
    // The child declares color null (transparent); the base provides.
    assert.equal(color?.label, '"red"');
    assert.deepEqual(color?.winner, { layer: asLayerName("base"), path: [] });
  });

  void it("answers the observable scan of one key in walk order with the winner index", () => {
    const assembled = assembleWorkshopSpace({ builtinTrees: syntheticTrees(), builtinSources: {}, userLayers: [] });
    const scan = scanOf({ space: assembled.space, address: { layer: asLayerName("transparentChild"), path: [] }, key: "color" });
    assert.deepEqual(
      scan.rows.map((row) => `${row.status}@${row.source.layer}`),
      ["transparent@transparentChild", "provides@base"],
    );
    assert.equal(scan.winnerIndex, 1);
    const own = scanOf({ space: assembled.space, address: { layer: asLayerName("child"), path: [] }, key: "size" });
    // The walk stops at the winner: only the provider is observed.
    assert.deepEqual(own.rows.map((row) => row.status), ["provides"]);
    assert.equal(own.winnerIndex, 0);
  });

  void it("answers the closure fold, specific first", () => {
    const assembled = assembleWorkshopSpace({ builtinTrees: syntheticTrees(), builtinSources: {}, userLayers: [] });
    const closure = closureOf({ space: assembled.space, address: { layer: asLayerName("child"), path: [] } });
    assert.equal(closure[0]?.layer, "child");
    assert.ok(closure.some((source) => source.layer === "base"));
  });

  void it("follows the refinement chain crank by crank, bounded and cycle-guarded", () => {
    const assembled = assembleWorkshopSpace({ builtinTrees: syntheticTrees(), builtinSources: {}, userLayers: [] });
    const chain = refinementChainOf({ space: assembled.space, address: { layer: asLayerName("chainA"), path: [] } });
    assert.deepEqual(
      chain.map(addressLabelOf),
      ["@chainB", "@chainC"],
    );
    // A cycle answers a bounded chain, never a loop.
    const cyclic = assembleWorkshopSpace({
      builtinTrees: { a: tree({ refines: [new LayerReference({ layer: asLayerName("b") })] }), b: tree({ refines: [new LayerReference({ layer: asLayerName("a") })] }) },
      builtinSources: {},
      userLayers: [],
    });
    const cyclicChain = refinementChainOf({ space: cyclic.space, address: { layer: asLayerName("a"), path: [] } });
    assert.ok(cyclicChain.length <= 8);
  });

  void it("labels values deterministically: scalars, strings, views, absent", () => {
    assert.equal(valueLabelOf({ value: 3 }), "3");
    assert.equal(valueLabelOf({ value: true }), "true");
    assert.equal(valueLabelOf({ value: "red" }), '"red"');
    assert.equal(valueLabelOf({ value: null }), "∅");
    assert.equal(valueLabelOf({ value: [1, "two"] }), '[1, "two"]');
    assert.equal(valueLabelOf({ value: new LayerReference({ layer: asLayerName("base") }) }), "@base");
    assert.equal(valueLabelOf({ value: new AddressView({ layer: asLayerName("child"), path: asLayerPath(["nested"]) }) }), "@child/nested");
    assert.equal(addressLabelOf({ layer: asLayerName("base"), path: asLayerPath([]) }), "@base");
    assert.equal(addressLabelOf({ layer: asLayerName("base"), path: asLayerPath(["a", "b"]) }), "@base/a/b");
  });

  void it("assembles the corpus and the shared formalisms into one space, failures visible", () => {
    const assembled = assembleWorkshopSpace({
      builtinTrees: { graph: tree({}) },
      builtinSources: { graph: "layer graph\n" },
      userLayers: [
        { name: "@alice/petri", source: 'layer @alice/petri\n  specification\n    petri\n      abstract place\n' },
        { name: "@bob/broken", source: "layer\n" },
      ],
    });
    // The user formalism joins the space under its own namespaced name.
    assert.deepEqual(assembled.layerNames, ["@alice/petri", "graph"]);
    assert.ok(assembled.space.layers["@alice/petri"] !== undefined);
    assert.equal(assembled.sources["@alice/petri"], 'layer @alice/petri\n  specification\n    petri\n      abstract place\n');
    // The unparsable source stays visible, never silently skipped.
    assert.deepEqual(assembled.parseFailures, ["@bob/broken"]);
  });
});

void describe("the shared layers loader (item 39, original #200)", () => {
  void it("keeps a failed source visible and loads the others", async () => {
    const { loadWorkshopLayers } = await import("../../src/services/workshopLayers.ts");
    const loaded = await loadWorkshopLayers({
      source: {
        listVisible: () =>
          Promise.resolve([
            { name: asFormalismName("@alice/one"), status: "draft" as const, visibility: "private" as const },
            { name: asFormalismName("@alice/two"), status: "draft" as const, visibility: "public" as const },
          ]),
        fetchSource: (name: FormalismName) =>
          name === "@alice/two"
            ? Promise.reject(new Error("timeout"))
            : Promise.resolve(asSourceText("layer @alice/one\n")),
      },
    });
    assert.deepEqual(
      loaded.layers.map((layer) => layer.name),
      ["@alice/one"],
    );
    assert.deepEqual(loaded.failures, [{ name: "@alice/two", reason: "timeout" }]);
  });
});
