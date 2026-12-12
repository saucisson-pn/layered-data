import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { LayerReference, PathReference } from "../../src/domain/addresses.ts";
import type { RawTree, RawValue } from "../../src/domain/addresses.ts";
import { parseLanguage } from "../../src/domain/language/parser.ts";
import { compileLanguage } from "../../src/domain/language/compiler.ts";
import { buildWorkshopInventory } from "../../src/models/workshopInventory.ts";
import type { WorkshopInventory } from "../../src/models/workshopInventory.ts";

// Anchor tests of the workshop inventory (item 38, original #202,
// #223, #231, #235): the corpus's measured shape - stable order,
// the two edge kinds, the family grouping by principal parent, the
// generations - and every count measured, never hardcoded. The
// fixtures are raw compiled trees, the kernel's own shape; the last
// test walks one real corpus file through the real parser.

/** Builds one tree the compiler's own way: a dictionary of raw values. */
function tree(entries: Record<string, RawValue>): RawTree {
  return entries;
}

/** A synthetic corpus of the tests: a chain, a diamond of uses and two families. */
function syntheticCorpus(): Readonly<Record<string, RawTree>> {
  return {
    "petrinet-scheme": tree({}),
    "pt-petrinet": tree({ refines: [new LayerReference({ layer: "petrinet-scheme" })] }),
    "colored-petrinet": tree({ refines: [new LayerReference({ layer: "petrinet-scheme" })] }),
    graph: tree({}),
    dag: tree({ refines: [new LayerReference({ layer: "graph" })] }),
    tree: tree({ refines: [new LayerReference({ layer: "graph" })] }),
    // wb1 refines weighted-bipartite (inheritance) and uses the tree
    // layer in a member, plus a path reference anchored to dag.
    "weighted-bipartite": tree({}),
    wb1: tree({
      refines: [new LayerReference({ layer: "weighted-bipartite" })],
      places: [new LayerReference({ layer: "tree" })],
      drawn: new PathReference({ anchor: "dag", path: ["node"] }),
    }),
  };
}

void describe("the workshop inventory (item 38)", () => {
  void it("lists the layers in the stable sorted order, never the insertion order", () => {
    const inventory = buildWorkshopInventory({ trees: syntheticCorpus() });
    assert.deepEqual(
      inventory.layers.map((layer) => layer.name),
      ["colored-petrinet", "dag", "graph", "petrinet-scheme", "pt-petrinet", "tree", "wb1", "weighted-bipartite"],
    );
  });

  void it("separates the two edge kinds: inheritance (refines) and use (original #235)", () => {
    const inventory = buildWorkshopInventory({ trees: syntheticCorpus() });
    const refines = inventory.edges.filter((edge) => edge.kind === "refines");
    const uses = inventory.edges.filter((edge) => edge.kind === "use");
    assert.deepEqual(
      refines.map((edge) => `${edge.from}->${edge.to}`),
      ["colored-petrinet->petrinet-scheme", "dag->graph", "pt-petrinet->petrinet-scheme", "tree->graph", "wb1->weighted-bipartite"],
    );
    // wb1 uses the tree layer (a member reference) and dag (a path
    // reference anchored to it); self references never count.
    assert.deepEqual(
      uses.map((edge) => `${edge.from}->${edge.to}`),
      ["wb1->dag", "wb1->tree"],
    );
    const wb1 = inventory.layers.find((layer) => layer.name === "wb1");
    assert.deepEqual(wb1?.uses, ["dag", "tree"]);
    assert.deepEqual(wb1?.refines, ["weighted-bipartite"]);
  });

  void it("groups the layers by principal parent - one family per head (original #231)", () => {
    const inventory = buildWorkshopInventory({ trees: syntheticCorpus() });
    assert.deepEqual(
      inventory.families.map((family) => `${family.name}: ${family.members.join(",")}`),
      [
        "graph: dag,graph,tree",
        "petrinet-scheme: colored-petrinet,petrinet-scheme,pt-petrinet",
        "weighted-bipartite: wb1,weighted-bipartite",
      ],
    );
  });

  void it("measures the generations as the longest walk from a root", () => {
    const inventory = buildWorkshopInventory({ trees: syntheticCorpus() });
    assert.equal(inventory.ranks["graph"], 0);
    assert.equal(inventory.ranks["petrinet-scheme"], 0);
    assert.equal(inventory.ranks["pt-petrinet"], 1);
    assert.equal(inventory.ranks["wb1"], 1);
    assert.equal(inventory.ranks["tree"], 1);
  });

  void it("measures every displayed count off the corpus, never a constant", () => {
    const inventory = buildWorkshopInventory({ trees: syntheticCorpus() });
    assert.deepEqual(inventory.counts, { layers: 8, refinements: 5, uses: 2, generations: 2, families: 3 });
  });

  void it("keeps a dangling refinement target out of the graph but in the layer's list", () => {
    const inventory = buildWorkshopInventory({
      trees: { a: tree({ refines: [new LayerReference({ layer: "elsewhere" })] }) },
    });
    assert.deepEqual(inventory.layers[0]?.refines, ["elsewhere"]);
    assert.deepEqual(inventory.edges.filter((edge) => edge.kind === "refines"), []);
    assert.deepEqual(inventory.counts, { layers: 1, refinements: 0, uses: 0, generations: 1, families: 1 });
  });

  void it("walks real corpus files through the real parser and compiler", () => {
    const trees: Record<string, RawTree> = {};
    for (const file of ["petrinet-scheme.ld", "pt-petrinet.ld", "multiset.ld", "record.ld"]) {
      const source = readFileSync("formalisms/kernel/" + file, "utf8");
      const parsed = parseLanguage({ source });
      assert.deepEqual(parsed.diagnostics, []);
      Object.assign(trees, compileLanguage({ layers: parsed.layers }).layers);
    }
    const inventory: WorkshopInventory = buildWorkshopInventory({ trees });
    // The real artifact: the scheme refines three absent layers (kept
    // in its list, no edge - the corpus does not serve them) and uses
    // the two layers it types its members with; pt-petrinet refines
    // the scheme, one real inheritance edge.
    const scheme = inventory.layers.find((layer) => layer.name === "petrinet-scheme");
    assert.ok(scheme !== undefined);
    assert.deepEqual(scheme.uses, ["multiset", "record"]);
    assert.equal(scheme.refines.length, 3);
    const pt = inventory.layers.find((layer) => layer.name === "pt-petrinet");
    assert.ok(pt !== undefined);
    assert.deepEqual(pt.refines, ["petrinet-scheme"]);
    assert.deepEqual(
      inventory.edges.map((edge) => `${edge.kind} ${edge.from}->${edge.to}`),
      ["refines pt-petrinet->petrinet-scheme", "use petrinet-scheme->multiset", "use petrinet-scheme->record"],
    );
  });
});
