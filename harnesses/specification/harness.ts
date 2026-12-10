// The executable specification harness (rebuild plan item 12).
//
// Runs under bare Node with native type stripping and measures the
// obligations of docs/specification.md over the real corpus and over
// dedicated spaces. Every obligation carries at least one property a
// deliberately wrong kernel fails: the mutation pass at the end
// patches the kernel source, reloads it as a module, replays the
// obligation's properties, and reports any wrong kernel the
// properties missed.
//
//   node harnesses/specification/harness.ts [corpus-directory]
//
// The corpus directory defaults to formalisms (the corpus of item
// 10); when absent the corpus passes are SKIPPED, loudly - never a
// complacent green. The mutation pass needs nothing but the source
// tree: it writes each patched module to a fresh temporary
// directory, rewrites its relative imports to absolute file URLs of
// the repository (the compiler's classes keep their identity), and
// imports it - the obligation properties then run against the
// wrong kernel exactly as they run against the real one.
//
// Obligation O9 was withdrawn from the specification (its guarantee
// became theorem T3, measured here); O15 and conformance C5/C6
// belong to the checks registry of item 15, not to the kernel.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";

import { asLayerName, asLayerPath, flatAddressKey } from "../../src/domain/identifiers.ts";
import {
  AddressView,
  PathReference,
  LayerReference,
  isDictionary,
  type Address,
  type RawTree,
  type RawValue,
} from "../../src/domain/addresses.ts";
import { parseLanguage } from "../../src/domain/language/parser.ts";
import { compileLanguage } from "../../src/domain/language/compiler.ts";
import { expandCitations } from "../../src/domain/language/citations.ts";
import { makeSpace, type Space, type ReadObservation } from "../../src/domain/space.ts";
import {
  layerOrder,
  desugarLayer,
  desugarSpace,
} from "../../src/domain/desugaring.ts";

// ---- the assertion kit ------------------------------------------------------

interface Kit {
  equal: (arg: { name: string; actual: unknown; expected: unknown }) => void;
  isTrue: (arg: { name: string; ok: boolean; detail?: string }) => void;
  readonly passed: number;
  readonly failed: number;
  readonly failures: readonly string[];
}

const makeKit = (): Kit => {
  let passed = 0;
  let failed = 0;
  const failures: string[] = [];
  const equal = ({ name, actual, expected }: { name: string; actual: unknown; expected: unknown }): void => {
    const actualText = JSON.stringify(actual);
    const expectedText = JSON.stringify(expected);
    if (actualText === expectedText) {
      passed++;
      return;
    }
    failed++;
    failures.push(name + "\n  actual " + actualText + "\n  expected " + expectedText);
  };
  const isTrue = ({ name, ok, detail }: { name: string; ok: boolean; detail?: string }): void => {
    if (ok) {
      passed++;
      return;
    }
    failed++;
    failures.push(name + (detail === undefined ? "" : "\n  " + detail));
  };
  return {
    equal,
    isTrue,
    get passed() {
      return passed;
    },
    get failed() {
      return failed;
    },
    get failures() {
      return failures;
    },
  };
};

// ---- the domain surface -----------------------------------------------------

/** What the properties drive: the space factory of the kernel under
 * test (real or patched) and its desugaring pass. */
interface Domain {
  makeSpace: typeof makeSpace;
  desugaring: {
    layerOrder: typeof layerOrder;
    desugarLayer: typeof desugarLayer;
    desugarSpace: typeof desugarSpace;
  };
}

const realDomain: Domain = {
  makeSpace,
  desugaring: { layerOrder, desugarLayer, desugarSpace },
};

// ---- assembly helpers -----------------------------------------------------

/** Brand an address at the harness boundary. */
const addressOf = ({ layer, segments }: { layer: string; segments: readonly string[] }): Address => [
  asLayerName(layer),
  asLayerPath(segments),
];

/** Compile .ld sources into the layer trees the kernel reads,
 * citations expanded; diagnostics must be empty or the fixture is
 * refused. */
const assemble = (source: string): Record<string, RawTree> => {
  const parsed = parseLanguage({ source });
  if (parsed.diagnostics.length > 0) {
    throw new Error("fixture diagnostics: " + JSON.stringify(parsed.diagnostics));
  }
  const compiled = compileLanguage({ layers: parsed.layers });
  return expandCitations({ layerTrees: compiled.layers, declarations: compiled.declarations });
};

/** Normalize a value of the kernel to plain comparable data: a view
 * is its [layer, path] pair, a reference its structure, a raw tree a
 * plain dictionary. */
const plain = (value: RawValue | AddressView | null): unknown => {
  if (value instanceof AddressView) return { view: [value.layer, value.path] };
  if (value instanceof PathReference) return { pathReference: [value.anchor, value.path, value.major] };
  if (value instanceof LayerReference) return { layerReference: [value.layer, value.major] };
  if (isDictionary(value)) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value)) out[key] = plain(value[key] ?? null);
    return out;
  }
  if (Array.isArray(value)) return value.map((item) => plain(item));
  return value;
};

/** Normalize any tree-shaped data (used for snapshots of raw trees
 * and census values). */
const plainTree = (value: unknown): unknown => {
  if (value instanceof AddressView) return { view: [value.layer, value.path] };
  if (value instanceof PathReference) return { pathReference: [value.anchor, value.path, value.major] };
  if (value instanceof LayerReference) return { layerReference: [value.layer, value.major] };
  if (Array.isArray(value)) return value.map((item) => plainTree(item));
  if (isDictionary(value)) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value)) out[key] = plainTree(value[key]);
    return out;
  }
  return value;
};

/** Narrow a raw child to a tree: the hand-built fixtures chain
 * dictionary accesses the type checker cannot narrow on the raw
 * value union. */
const subTree = ({ node, key }: { node: RawTree | undefined; key: string }): RawTree | undefined => {
  if (node === undefined) return undefined;
  const child = node[key];
  return isDictionary(child) ? child : undefined;
};

/** A read, normalized to plain data, with its status scan. */
const readPlain = (
  { space, layer, segments, key }: { space: Space; layer: string; segments: readonly string[]; key: string },
): { value: unknown; statuses: string[] } => {
  const scan: ReadObservation[] = [];
  const value = space.read({ layer: asLayerName(layer), path: asLayerPath(segments), key, scan });
  return { value: plain(value), statuses: scan.map((observation) => observation.status) };
};

/** The kernel methods take branded addresses; the harness brands at
 * these boundaries and normalizes to plain data. */
const closureList = ({ space, layer, segments }: { space: Space; layer: string; segments: readonly string[] }): Array<[string, string[]]> =>
  space.closure({ layer: asLayerName(layer), path: asLayerPath(segments) }).map((source) => [
    source[0],
    source[1].map((segment) => segment as string),
  ]);
const keyList = ({ space, layer, segments }: { space: Space; layer: string; segments: readonly string[] }): string[] =>
  space.keys({ layer: asLayerName(layer), path: asLayerPath(segments) });
const anchorList = ({ space, layer, segments }: { space: Space; layer: string; segments: readonly string[] }): string[] =>
  space.anchorsAt({ layer: asLayerName(layer), path: asLayerPath(segments) });
const touchOf = ({ space, layer, segments }: { space: Space; layer: string; segments: readonly string[] }): void => {
  space.touch({ layer: asLayerName(layer), path: asLayerPath(segments) });
};

/** The desugaring fixture dz, built by hand: the language has no
 * implicits act (measured), so the desugaring trees carry the
 * reference instances directly. */
const dzTrees = (): Record<string, RawTree> => ({
  "dz-a": { implicits: [new PathReference({ anchor: asLayerName("dz-z"), path: asLayerPath(["q"]) })], c: {} },
  "dz-z": { q: { implicits: [new PathReference({ anchor: asLayerName("dz-w"), path: asLayerPath([]) })] } },
  "dz-b": {
    refines: [new LayerReference({ layer: asLayerName("dz-a") }), new LayerReference({ layer: asLayerName("dz-z") })],
    mid: { d: { refines: [new PathReference({ anchor: asLayerName("dz-a"), path: asLayerPath(["c"]) })], e: {} } },
  },
});

/** Snapshot a tree record as plain data, layer by layer, in key
 * insertion order. */
const snapshotTrees = (trees: Record<string, RawTree>): string => {
  const out: Record<string, unknown> = {};
  for (const name of Object.keys(trees)) out[name] = plainTree(trees[name]);
  return JSON.stringify(out);
};

// ---- the obligations over dedicated spaces ----------------------------------

interface Obligation {
  id: string;
  title: string;
  run: (args: { kit: Kit; domain: Domain }) => void;
}

const obligations: Obligation[] = [
  {
    id: "O1",
    title: "a scalar is never a node",
    run: ({ kit, domain }) => {
      const trees = assemble([
        "layer aa",
        "  box",
        "    one = 1",
        "",
        "layer ab",
        "  box",
        "    two = 2",
        "",
        "layer ac refines @aa then @ab",
      ].join("\n"));
      const space = domain.makeSpace(trees);
      kit.equal({
        name: "O1: the closure of a scalar member is empty",
        actual: closureList({ space: space, layer: "ac", segments: ["box", "one"] }),
        expected: [],
      });
      kit.equal({
        name: "O1: the anchors of a scalar member are empty",
        actual: anchorList({ space: space, layer: "ac", segments: ["box", "one"] }),
        expected: [],
      });
      kit.equal({
        name: "O1: a scalar still reads as a value",
        actual: readPlain({ space: space, layer: "ac", segments: ["box"], key: "one" }).value,
        expected: 1,
      });
    },
  },
  {
    id: "O2",
    title: "the own node precedes the chain",
    run: ({ kit, domain }) => {
      const trees = assemble([
        "layer da",
        "  places",
        "    size = 1",
        "  weight = 7",
        "",
        "layer db refines @da",
        "  extend places",
        "    color = \"red\"",
        "",
        "layer dc refines @db",
        "  extend places",
        "    size = 3",
      ].join("\n"));
      const space = domain.makeSpace(trees);
      kit.equal({
        name: "O2: the closure runs from the own node to the generic chain",
        actual: closureList({ space: space, layer: "dc", segments: ["places"] }),
        expected: [
          ["dc", ["places"]],
          ["db", ["places"]],
          ["da", ["places"]],
        ],
      });
      kit.equal({
        name: "O2: the own layer wins the read (first-wins)",
        actual: readPlain({ space: space, layer: "dc", segments: ["places"], key: "size" }).value,
        expected: 3,
      });
      // The miniature diamond of the re-rooting section: the
      // re-rooted edge_type of the reading layer precedes the
      // generic one in the closure.
      const diamond = domain.makeSpace(assemble([
        "layer da1",
        "  edge_type",
        "    weight = 1",
        "",
        "layer da2 refines @da1",
        "  extend edge_type",
        "    extra = 2",
        "  spec",
        "    arc refines @da2/edge_type",
        "  arcs",
        "    a1 refines @da2/spec/arc",
        "",
        "layer da3 refines @da2",
        "  extend edge_type",
        "    override weight = 5",
      ].join("\n")));
      const closure = closureList({ space: diamond, layer: "da3", segments: ["arcs", "a1"] });
      const ownEdge = closure.findIndex((entry) => entry[0] === "da3" && entry[1].join("/") === "edge_type");
      const inheritedEdge = closure.findIndex((entry) => entry[0] === "da2" && entry[1].join("/") === "edge_type");
      kit.isTrue({
        name: "O2: the re-rooted specific source precedes the generic one",
        ok: ownEdge >= 0 && inheritedEdge >= 0 && ownEdge < inheritedEdge,
        detail: "own at " + ownEdge + ", inherited at " + inheritedEdge,
      });
    },
  },
  {
    id: "O3",
    title: "the closure is deduplicated",
    run: ({ kit, domain }) => {
      const trees = assemble([
        "layer u1",
        "  items",
        "    a = 1",
        "",
        "layer u2 refines @u1",
        "  extend items",
        "    b = 2",
        "",
        "layer u3 refines @u2",
        "  bundle refines @u3/items",
      ].join("\n"));
      const space = domain.makeSpace(trees);
      kit.equal({
        name: "O3: a source reached by several routes appears once",
        actual: closureList({ space: space, layer: "u3", segments: ["bundle"] }),
        expected: [
          ["u3", ["bundle"]],
          ["u2", ["items"]],
          ["u1", ["items"]],
        ],
      });
      kit.equal({
        name: "O3: the aliased members dedup under the first winner",
        actual: keyList({ space: space, layer: "u3", segments: ["bundle"] }),
        expected: ["b", "a"],
      });
      // The double route: a designation that normalizes to a
      // source the union shadow already pushed - the pushed target
      // stays unique.
      const double = domain.makeSpace(assemble([
        "layer w1",
        "  items",
        "    a = 1",
        "",
        "layer w2 refines @w1",
        "  extend items",
        "    b = 2",
        "",
        "layer w3 refines @w2",
        "  bundle refines @w3/items",
        "",
        "layer w4 refines @w3",
        "  double refines @w4/bundle then @w4/items",
      ].join("\n")));
      kit.equal({
        name: "O3: a source reached by designation and by shadow appears once",
        actual: closureList({ space: double, layer: "w4", segments: ["double"] }),
        expected: [
          ["w4", ["double"]],
          ["w3", ["bundle"]],
          ["w2", ["items"]],
          ["w1", ["items"]],
        ],
      });
    },
  },
  {
    id: "O4",
    title: "the parent's members are never re-expanded",
    run: ({ kit, domain }) => {
      const trees = assemble([
        "layer q1",
        "  box",
        "    inner refines @q1/e1",
        "      a = 1",
        "  e1",
        "    b = 1",
        "",
        "layer q2 refines @q1",
        "  box",
        "    inner refines @q2/e2",
        "      a = 2",
        "  e2",
        "    c = 1",
      ].join("\n"));
      const space = domain.makeSpace(trees);
      kit.equal({
        name: "O4: an inherited member carrying entries stays bare",
        actual: closureList({ space: space, layer: "q2", segments: ["box", "inner"] }),
        expected: [
          ["q2", ["box", "inner"]],
          ["q2", ["e2"]],
          ["q1", ["box", "inner"]],
        ],
      });
      kit.equal({
        name: "O4: the inherited member's designations stay unread",
        actual: readPlain({ space: space, layer: "q2", segments: ["box", "inner"], key: "b" }).value,
        expected: null,
      });
      kit.equal({
        name: "O4: the own member's keys only",
        actual: keyList({ space: space, layer: "q2", segments: ["box", "inner"] }),
        expected: ["a", "c"],
      });
    },
  },
  {
    id: "O5",
    title: "the cycle guard terminates, records, never throws",
    run: ({ kit, domain }) => {
      const source = [
        "layer ca refines @cb",
        "",
        "layer cb refines @ca",
        "  extend node",
        "    x = 1",
      ].join("\n");
      let terminated = true;
      let detail = "";
      let space: Space | null = null;
      try {
        space = domain.makeSpace(assemble(source));
        closureList({ space: space, layer: "ca", segments: [] });
        closureList({ space: space, layer: "cb", segments: [] });
      } catch (error) {
        terminated = false;
        detail = String(error);
      }
      kit.isTrue({
        name: "O5: the walk of a layer-level cycle terminates, never throws",
        ok: terminated,
        detail,
      });
      if (space !== null) {
        kit.equal({
          name: "O5: the guarded cycle yields its two layers, no more",
          actual: closureList({ space: space, layer: "ca", segments: [] }),
          expected: [
            ["ca", []],
            ["cb", []],
          ],
        });
        kit.isTrue({
          name: "O5: the guard is recorded as a diagnostic",
          ok: space.diagnostics.some((diagnostic) => diagnostic.kind === "cycle-guard"),
        });
      }
    },
  },
  {
    id: "O6",
    title: "the anchor search runs longest-first, late binding",
    run: ({ kit, domain }) => {
      // Late binding: a reference resolves at read time, in the
      // reading layer; the origin layer without the anchor leaves
      // it unresolved, recorded, never fatal.
      const late = domain.makeSpace(assemble([
        "layer lroot",
        "  point = @lchild/missing",
        "",
        "layer lchild refines @lroot",
        "  extend missing",
        "    found = 9",
      ].join("\n")));
      kit.equal({
        name: "O6: the reading layer resolves the chain member's reference",
        actual: readPlain({ space: late, layer: "lchild", segments: [], key: "point" }).value,
        expected: { view: ["lchild", ["missing"]] },
      });
      kit.equal({
        name: "O6: the origin layer has no such anchor - unresolved",
        actual: readPlain({ space: late, layer: "lroot", segments: [], key: "point" }).value,
        expected: null,
      });
      // The deepest anchor of the holder wins: `child` names a node
      // two prefixes deep AND a layer of the chain - the deepest
      // prefix is the reading position, the root would miss qq.
      const deep = domain.makeSpace(assemble([
        "layer o6a",
        "  deep",
        "    child",
        "",
        "layer child",
        "  qq = 42",
        "",
        "layer o6b refines @o6a then @child",
        "  deep",
        "    child",
        "      qq = 7",
        "      point = @child/qq",
      ].join("\n")));
      kit.equal({
        name: "O6: the deepest prefix of the holder resolves first",
        actual: readPlain({ space: deep, layer: "o6b", segments: ["deep", "child"], key: "point" }).value,
        expected: 7,
      });
    },
  },
  {
    id: "O7",
    title: "the anchors are the ordered, deduplicated union",
    run: ({ kit, domain }) => {
      const trees = assemble([
        "layer aa",
        "  box",
        "    one = 1",
        "",
        "layer ab",
        "  box",
        "    two = 2",
        "",
        "layer ac refines @aa then @ab",
      ].join("\n"));
      const space = domain.makeSpace(trees);
      kit.equal({
        name: "O7: the layer names of the chain, in order",
        actual: anchorList({ space: space, layer: "ac", segments: [] }),
        expected: ["ac", "aa", "ab"],
      });
      kit.equal({
        name: "O7: the last segment of each source, deduplicated",
        actual: anchorList({ space: space, layer: "ac", segments: ["box"] }),
        expected: ["box"],
      });
      const union = domain.makeSpace(assemble([
        "layer u1",
        "  items",
        "    a = 1",
        "",
        "layer u2 refines @u1",
        "  extend items",
        "    b = 2",
        "",
        "layer u3 refines @u2",
        "  bundle refines @u3/items",
      ].join("\n")));
      kit.equal({
        name: "O7: the union's anchor list deduplicates the shadow",
        actual: anchorList({ space: union, layer: "u3", segments: ["bundle"] }),
        expected: ["bundle", "items"],
      });
    },
  },
  {
    id: "O8",
    title: "the observable statuses of the walk",
    run: ({ kit, domain }) => {
      const trees = assemble([
        "layer ta",
        "  abstract slot",
        "  value = 1",
        "",
        "layer tb refines @ta",
      ].join("\n"));
      const space = domain.makeSpace(trees);
      const transparent = readPlain({ space: space, layer: "tb", segments: [], key: "slot" });
      kit.equal({ name: "O8: the abstract slot stays silent", actual: transparent.value, expected: null });
      kit.equal({
        name: "O8: absent on the own layer, transparent on the chain",
        actual: transparent.statuses,
        expected: ["absent", "transparent"],
      });
      kit.equal({
        name: "O8: the walk stops at the first provider",
        actual: readPlain({ space: space, layer: "tb", segments: [], key: "value" }).statuses,
        expected: ["absent", "provides"],
      });
      kit.equal({
        name: "O8: nobody knows the key - every source absent",
        actual: readPlain({ space: space, layer: "tb", segments: [], key: "nothing" }).statuses,
        expected: ["absent", "absent"],
      });
    },
  },
  {
    id: "O10",
    title: "membership is first-wins over the union",
    run: ({ kit, domain }) => {
      const trees = assemble([
        "layer u1",
        "  items",
        "    a = 1",
        "",
        "layer u2 refines @u1",
        "  extend items",
        "    b = 2",
        "",
        "layer u3 refines @u2",
        "  bundle refines @u3/items",
        "",
        "layer u4",
        "  box",
        "    a = 9",
        "",
        "layer u5 refines @u1 then @u4",
        "  bundle refines @u5/items then @u5/box",
      ].join("\n"));
      const space = domain.makeSpace(trees);
      kit.equal({
        name: "O10: the designated view carries its whole chain (shadow)",
        actual: closureList({ space: space, layer: "u3", segments: ["bundle"] }),
        expected: [
          ["u3", ["bundle"]],
          ["u2", ["items"]],
          ["u1", ["items"]],
        ],
      });
      kit.equal({
        name: "O10: the first declared designation wins the read",
        actual: readPlain({ space: space, layer: "u5", segments: ["bundle"], key: "a" }).value,
        expected: 1,
      });
      kit.equal({
        name: "O10: the aliased key dedups under the first winner",
        actual: keyList({ space: space, layer: "u5", segments: ["bundle"] }),
        expected: ["a"],
      });
    },
  },
  {
    id: "O11",
    title: "the keys enumerate the closure, first-wins",
    run: ({ kit, domain }) => {
      const trees = assemble([
        "layer da",
        "  places",
        "    size = 1",
        "",
        "layer db refines @da",
        "  extend places",
        "    color = \"red\"",
        "",
        "layer dc refines @db",
        "  extend places",
        "    size = 3",
      ].join("\n"));
      const space = domain.makeSpace(trees);
      kit.equal({
        name: "O11: the members of every source, in closure order",
        actual: keyList({ space: space, layer: "dc", segments: ["places"] }),
        expected: ["size", "color"],
      });
      const slots = domain.makeSpace(assemble([
        "layer ta",
        "  abstract slot",
        "  value = 1",
        "",
        "layer tb refines @ta",
      ].join("\n")));
      kit.equal({
        name: "O11: a null declaration stays enumerated (the abstract slot)",
        actual: keyList({ space: slots, layer: "tb", segments: [] }),
        expected: ["slot", "value"],
      });
    },
  },
  {
    id: "O12",
    title: "the desugaring copy is idempotent",
    run: ({ kit, domain }) => {
      const trees = dzTrees();
      const space = domain.makeSpace(trees);
      domain.desugaring.desugarSpace(space);
      kit.equal({
        name: "O12: the implicits of the root land on its children",
        actual: plainTree(trees["dz-a"]?.c),
        expected: { refines: [{ pathReference: ["dz-z", ["q"], null] }] },
      });
      kit.equal({
        name: "O12: the inherited implicits reach the models too",
        actual: plainTree(trees["dz-b"]?.mid),
        expected: {
          d: {
            refines: [{ pathReference: ["dz-a", ["c"], null] }, { pathReference: ["dz-w", [], null] }],
            e: { refines: [{ pathReference: ["dz-w", [], null] }] },
          },
          refines: [{ pathReference: ["dz-z", ["q"], null] }],
        },
      });
      const snapshot = snapshotTrees(trees);
      domain.desugaring.desugarSpace(domain.makeSpace(trees));
      kit.equal({
        name: "O12: a second pass copies nothing new",
        actual: snapshotTrees(trees),
        expected: snapshot,
      });
    },
  },
  {
    id: "O13",
    title: "the desugaring pass runs in topological order",
    run: ({ kit, domain }) => {
      const trees = dzTrees();
      const space = domain.makeSpace(trees);
      kit.equal({
        name: "O13: the layer order runs the sources first",
        actual: domain.desugaring.layerOrder(trees),
        expected: ["dz-a", "dz-z", "dz-b"],
      });
      domain.desugaring.desugarSpace(space);
      kit.equal({
        name: "O13: the topological pass lands the inherited entry on the grandchild",
        actual: plainTree(subTree({ node: subTree({ node: subTree({ node: trees["dz-b"], key: "mid" }), key: "d" }), key: "e" })),
        expected: { refines: [{ pathReference: ["dz-w", [], null] }] },
      });
      // The order is load-bearing, measured: the same trees driven
      // in the reversed order leave the grandchild bare.
      const wrong = dzTrees();
      const wrongSpace = domain.makeSpace(wrong);
      for (const layer of [...domain.desugaring.layerOrder(wrong)].reverse()) {
        domain.desugaring.desugarLayer({ space: wrongSpace, layer });
      }
      kit.equal({
        name: "O13: the reversed order leaves the grandchild bare - the order is load-bearing",
        actual: plainTree(subTree({ node: subTree({ node: subTree({ node: wrong["dz-b"], key: "mid" }), key: "d" }), key: "e" })),
        expected: {},
      });
    },
  },
  {
    id: "O14",
    title: "a designation normalizes to a concrete source",
    run: ({ kit, domain }) => {
      const trees = assemble([
        "layer u1",
        "  items",
        "    a = 1",
        "",
        "layer u2 refines @u1",
        "  extend items",
        "    b = 2",
        "",
        "layer u3 refines @u2",
        "  bundle refines @u3/items",
      ].join("\n"));
      const space = domain.makeSpace(trees);
      kit.equal({
        name: "O14: the designated node normalizes to its first concrete source",
        actual: closureList({ space: space, layer: "u3", segments: ["bundle"] }),
        expected: [
          ["u3", ["bundle"]],
          ["u2", ["items"]],
          ["u1", ["items"]],
        ],
      });
      const sources = closureList({ space: space, layer: "u3", segments: ["bundle"] });
      kit.isTrue({
        name: "O14: every source of the closure is concrete",
        ok: sources.every(([layer, segments]) => space.raw({ layer: asLayerName(layer), path: asLayerPath(segments) }) !== null),
        detail: JSON.stringify(sources),
      });
    },
  },
  {
    id: "O16",
    title: "a tainted closure is never memoized",
    run: ({ kit, domain }) => {
      const source = [
        "layer ca refines @cb",
        "",
        "layer cb refines @ca",
        "  extend node",
        "    x = 1",
      ].join("\n");
      const space = domain.makeSpace(assemble(source));
      closureList({ space: space, layer: "ca", segments: [] });
      kit.isTrue({
        name: "O16: the guarded cycle left the journal empty",
        ok: space.memoSize() === 0,
        detail: "memo size " + space.memoSize(),
      });
      // The cycle of three chained nodes: the guard fires, the
      // results stay unmemorized.
      const ring = domain.makeSpace(assemble([
        "layer xa refines @xb",
        "  hub refines @xb/n1",
        "",
        "layer xb refines @xa",
        "  n1 refines @xb/deep",
        "  deep refines @xa/hub",
      ].join("\n")));
      closureList({ space: ring, layer: "xa", segments: ["hub"] });
      kit.isTrue({
        name: "O16: the guarded node cycle left the journal empty too",
        ok: ring.memoSize() === 0,
        detail: "memo size " + ring.memoSize(),
      });
      kit.isTrue({
        name: "O16: the node cycle is recorded, never thrown",
        ok: ring.diagnostics.some((diagnostic) => diagnostic.kind === "cycle-guard"),
      });
    },
  },
  {
    id: "O17",
    title: "the guard taints the frames in progress",
    run: ({ kit, domain }) => {
      const source = [
        "layer ca refines @cb",
        "",
        "layer cb refines @ca",
        "  extend node",
        "    x = 1",
      ].join("\n");
      const spaceA = domain.makeSpace(assemble(source));
      closureList({ space: spaceA, layer: "ca", segments: [] });
      kit.isTrue({
        name: "O17: a cycle walk memorizes nothing",
        ok: spaceA.memoSize() === 0,
        detail: "memo size " + spaceA.memoSize(),
      });
      // The observed results never depend on call order (C8): two
      // fresh spaces walked in opposite orders answer the same.
      const spaceB = domain.makeSpace(assemble(source));
      closureList({ space: spaceB, layer: "cb", segments: [] });
      closureList({ space: spaceB, layer: "ca", segments: [] });
      const spaceC = domain.makeSpace(assemble(source));
      closureList({ space: spaceC, layer: "ca", segments: [] });
      closureList({ space: spaceC, layer: "cb", segments: [] });
      kit.equal({
        name: "O17: the guarded results never depend on call order (C8)",
        actual: [closureList({ space: spaceB, layer: "ca", segments: [] }), closureList({ space: spaceB, layer: "cb", segments: [] })],
        expected: [closureList({ space: spaceC, layer: "ca", segments: [] }), closureList({ space: spaceC, layer: "cb", segments: [] })],
      });
    },
  },
  {
    id: "O18",
    title: "a memoized composition inherits the dependencies it reads",
    run: ({ kit, domain }) => {
      const source = [
        "layer mbase",
        "  places",
        "    spec",
        "      vtype",
        "        color = \"red\"",
        "    size = 1",
        "  places2",
        "    size = 2",
        "",
        "layer mchild refines @mbase",
        "  vertices refines @mchild/places/spec/vtype",
        "    name = \"v\"",
      ].join("\n");
      const space = domain.makeSpace(assemble(source));
      kit.equal({
        name: "O18: the chained member reads through the walked path",
        actual: readPlain({ space: space, layer: "mchild", segments: ["vertices"], key: "color" }).value,
        expected: "red",
      });
      touchOf({ space: space, layer: "mchild", segments: ["brand-new"] });
      kit.equal({
        name: "O18: an addition declares its path - zero invalidation",
        actual: space.staleMemoKeys(),
        expected: [],
      });
      touchOf({ space: space, layer: "mbase", segments: ["places"] });
      const stale = space.staleMemoKeys();
      kit.isTrue({
        name: "O18: the composed entry invalidates with its dependency, not its address",
        ok: stale.includes(flatAddressKey({ layer: asLayerName("mchild"), path: asLayerPath(["vertices"]) })),
        detail: "stale: " + JSON.stringify(stale),
      });
      // The memoized composition: the designated node is read
      // FIRST (its memo is warm), then the composed entry reads it
      // back - the composition inherits the dependencies of the
      // memo entry it consults, or its own memo is blind.
      const warm = domain.makeSpace(assemble(source));
      kit.equal({
        name: "O18: the designated node reads on its own first",
        actual: readPlain({ space: warm, layer: "mchild", segments: ["places", "spec", "vtype"], key: "color" }).value,
        expected: "red",
      });
      kit.equal({
        name: "O18: the composed entry reads the same node through the journal",
        actual: readPlain({ space: warm, layer: "mchild", segments: ["vertices"], key: "color" }).value,
        expected: "red",
      });
      touchOf({ space: warm, layer: "mbase", segments: ["places"] });
      const warmStale = warm.staleMemoKeys();
      kit.isTrue({
        name: "O18: the composition over warm memos still invalidates with the dependency",
        ok: warmStale.includes(flatAddressKey({ layer: asLayerName("mchild"), path: asLayerPath(["vertices"]) })),
        detail: "stale: " + JSON.stringify(warmStale),
      });
      // The observer over a guarded cycle: the cycle's frames die
      // unmemorized (O16), so the dependencies they collected reach
      // the composing entry ONLY through the frame inheritance -
      // without it the observer's memo is blind to the cycle's
      // reads, and no re-lecture ever compensates (there is no memo
      // of a tainted frame to hit).
      const cyclic = domain.makeSpace(assemble([
        "layer oa",
        "  deep",
        "    x = 1",
        "",
        "layer ob refines @oa",
        "  cyc1 refines @ob/cyc2",
        "  cyc2 refines @ob/cyc1",
        "",
        "layer oc refines @ob",
        "  obs refines @ob/cyc1",
      ].join("\n")));
      const observed = closureList({ space: cyclic, layer: "oc", segments: ["obs"] });
      kit.isTrue({
        name: "O18: the cycle observer reads the guarded members",
        ok: observed.length >= 3,
        detail: "closure " + JSON.stringify(observed),
      });
      touchOf({ space: cyclic, layer: "ob", segments: ["cyc2"] });
      const cyclicStale = cyclic.staleMemoKeys();
      kit.isTrue({
        name: "O18: the observer invalidates with the guarded cycle's read",
        ok: cyclicStale.includes(flatAddressKey({ layer: asLayerName("oc"), path: asLayerPath(["obs"]) })),
        detail: "stale: " + JSON.stringify(cyclicStale),
      });
    },
  },
  {
    id: "C7",
    title: "an event covers exactly its prefix",
    run: ({ kit, domain }) => {
      const source = [
        "layer mbase",
        "  places",
        "    spec",
        "      vtype",
        "        color = \"red\"",
        "    size = 1",
        "  places2",
        "    size = 2",
        "",
        "layer mchild refines @mbase",
        "  vertices refines @mchild/places/spec/vtype",
        "    name = \"v\"",
      ].join("\n");
      const space = domain.makeSpace(assemble(source));
      kit.equal({
        name: "C7: the chained member reads through the walked path",
        actual: readPlain({ space: space, layer: "mchild", segments: ["vertices"], key: "color" }).value,
        expected: "red",
      });
      kit.equal({
        name: "C7: places2 is read before any event",
        actual: readPlain({ space: space, layer: "mbase", segments: ["places2"], key: "size" }).value,
        expected: 2,
      });
      touchOf({ space: space, layer: "mbase", segments: ["places"] });
      const stale = space.staleMemoKeys();
      kit.isTrue({
        name: "C7: a restructure of places invalidates the closure of vertices",
        ok: stale.includes(flatAddressKey({ layer: asLayerName("mchild"), path: asLayerPath(["vertices"]) })),
        detail: "stale: " + JSON.stringify(stale),
      });
      kit.isTrue({
        name: "C7: places never covers places2 - the prefix is exact",
        ok:
          !stale.includes(flatAddressKey({ layer: asLayerName("mchild"), path: asLayerPath(["places2"]) })) &&
          !stale.includes(flatAddressKey({ layer: asLayerName("mbase"), path: asLayerPath(["places2"]) })),
        detail: "stale: " + JSON.stringify(stale),
      });
      const afterRecomputeClosure = closureList({ space: space, layer: "mchild", segments: ["vertices"] });
      const afterRecompute = space.staleMemoKeys();
      kit.isTrue({
        name: "C7: a recomputed entry re-stamps - valid again",
        ok: !afterRecompute.includes(flatAddressKey({ layer: asLayerName("mchild"), path: asLayerPath(["vertices"]) })),
        detail: "closure " + JSON.stringify(afterRecomputeClosure) + "\n  stale: " + JSON.stringify(afterRecompute),
      });
      // The root write protocol: a write at the layer root (an
      // empty path) covers the whole layer - every memoized entry
      // that depends on the layer dies, the entries of the other
      // layers survive. The empty-path branch of the covering test,
      // measured (review of PR #97).
      const rooted = domain.makeSpace(assemble([
        "layer rbase",
        "  shared",
        "    size = 1",
        "layer rother",
        "  own",
        "    size = 2",
        "layer reuser refines @rbase",
        "  taken refines @rbase/shared",
        "    size = 3",
      ].join("\n")));
      kit.equal({
        name: "C7: the root write protocol - the reads before any event",
        actual: [readPlain({ space: rooted, layer: "reuser", segments: ["taken"], key: "size" }).value, readPlain({ space: rooted, layer: "rother", segments: ["own"], key: "size" }).value],
        expected: [3, 2],
      });
      touchOf({ space: rooted, layer: "rbase", segments: [] });
      const rootStale = rooted.staleMemoKeys();
      kit.isTrue({
        name: "C7: a root write invalidates every dependent entry of the layer",
        ok: rootStale.includes(flatAddressKey({ layer: asLayerName("reuser"), path: asLayerPath(["taken"]) })),
        detail: "stale: " + JSON.stringify(rootStale),
      });
      kit.isTrue({
        name: "C7: a root write leaves the other layers alive",
        ok: rootStale.every((key) => key !== flatAddressKey({ layer: asLayerName("rother"), path: asLayerPath(["own"]) })),
        detail: "stale: " + JSON.stringify(rootStale),
      });
      // Non-vacuous: the surviving entry dies exactly at the write
      // of its OWN layer's root - it was memoized all along.
      touchOf({ space: rooted, layer: "rother", segments: [] });
      const ownStale = rooted.staleMemoKeys();
      kit.isTrue({
        name: "C7: the survivor dies at its own layer's root write, not before",
        ok: ownStale.includes(flatAddressKey({ layer: asLayerName("rother"), path: asLayerPath(["own"]) })),
        detail: "stale: " + JSON.stringify(ownStale),
      });
    },
  },
  {
    id: "T1",
    title: "confluence: the declared order of incomparable sources decides",
    run: ({ kit, domain }) => {
      const trees = assemble([
        "layer u1",
        "  items",
        "    a = 1",
        "",
        "layer u2 refines @u1",
        "  extend items",
        "    b = 2",
        "",
        "layer u3 refines @u2",
        "  bundle refines @u3/items",
        "",
        "layer u4",
        "  box",
        "    a = 9",
        "",
        "layer u5 refines @u1 then @u4",
        "  bundle refines @u5/items then @u5/box",
      ].join("\n"));
      const space = domain.makeSpace(trees);
      kit.equal({
        name: "T1: two incomparable providers - the declared order reads the first",
        actual: readPlain({ space: space, layer: "u5", segments: ["bundle"], key: "a" }).value,
        expected: 1,
      });
      kit.equal({
        name: "T1: the declared order is measured by the status walk",
        actual: readPlain({ space: space, layer: "u5", segments: ["bundle"], key: "a" }).statuses,
        expected: ["absent", "provides"],
      });
      const chain = domain.makeSpace(assemble([
        "layer da",
        "  places",
        "    size = 1",
        "",
        "layer db refines @da",
        "  extend places",
        "    color = \"red\"",
        "",
        "layer dc refines @db",
        "  extend places",
        "    size = 3",
      ].join("\n")));
      kit.equal({
        name: "T1: the comparable chain reads the most specific first",
        actual: readPlain({ space: chain, layer: "dc", segments: ["places"], key: "size" }).value,
        expected: 3,
      });
    },
  },
  {
    id: "T2",
    title: "conservativity: reading consults exactly the chain",
    run: ({ kit, domain }) => {
      const trees = assemble([
        "layer t2a",
        "  places",
        "    size = 1",
        "",
        "layer t2b refines @t2a",
        "  extend places",
        "    color = \"red\"",
        "",
        "layer t2c refines @t2b",
        "  extend places",
        "    size = 3",
        "",
        "layer outsider",
        "  places",
        "    size = 99",
      ].join("\n"));
      const space = domain.makeSpace(trees);
      kit.equal({
        name: "T2: an unrelated layer of the space never enters the closure",
        actual: closureList({ space: space, layer: "t2c", segments: ["places"] }),
        expected: [
          ["t2c", ["places"]],
          ["t2b", ["places"]],
          ["t2a", ["places"]],
        ],
      });
      kit.equal({
        name: "T2: the unrelated value stays unread",
        actual: readPlain({ space: space, layer: "t2c", segments: ["places"], key: "size" }).value,
        expected: 3,
      });
    },
  },
  {
    id: "T3",
    title: "monotonicity: a declared member stays enumerated",
    run: ({ kit, domain }) => {
      const trees = assemble([
        "layer ta",
        "  abstract slot",
        "  value = 1",
        "",
        "layer tb refines @ta",
      ].join("\n"));
      const space = domain.makeSpace(trees);
      kit.equal({
        name: "T3: a null declaration stays enumerated - the abstract slot",
        actual: keyList({ space: space, layer: "tb", segments: [] }),
        expected: ["slot", "value"],
      });
      const chain = domain.makeSpace(assemble([
        "layer da",
        "  places",
        "    size = 1",
        "",
        "layer db refines @da",
        "  extend places",
        "    color = \"red\"",
      ].join("\n")));
      const before = keyList({ space: chain, layer: "db", segments: ["places"] });
      const grown = domain.makeSpace(assemble([
        "layer da",
        "  places",
        "    size = 1",
        "",
        "layer db refines @da",
        "  extend places",
        "    color = \"red\"",
        "",
        "layer dc refines @db",
        "  extend places",
        "    size = 3",
      ].join("\n")));
      const after = keyList({ space: grown, layer: "db", segments: ["places"] });
      kit.isTrue({
        name: "T3: growing the stack never removes keys",
        ok: before.every((key) => after.includes(key)),
        detail: "before " + JSON.stringify(before) + ", after " + JSON.stringify(after),
      });
    },
  },
];

// ---- corpus helpers ---------------------------------------------------------

/** Every .ld file under the corpus directory, recursively. */
const corpusLayerFiles = (directory: string): string[] => {
  const files: string[] = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...corpusLayerFiles(full));
    else if (entry.name.endsWith(".ld")) files.push(full);
  }
  return files.sort();
};

/** Assemble a corpus directory into the layer trees of one space. */
const assembleCorpus = (directory: string): Record<string, RawTree> => {
  const trees: Record<string, RawTree> = {};
  for (const file of corpusLayerFiles(directory)) {
    const parsed = parseLanguage({ source: fs.readFileSync(file, "utf8") });
    if (parsed.diagnostics.length > 0) {
      throw new Error("corpus diagnostics in " + file + ": " + JSON.stringify(parsed.diagnostics));
    }
    const compiled = compileLanguage({ layers: parsed.layers });
    const expanded = expandCitations({ layerTrees: compiled.layers, declarations: compiled.declarations });
    for (const name of Object.keys(expanded)) trees[name] = expanded[name] as RawTree;
  }
  return trees;
};

/** Every address of a tree set: the layer roots and every
 * dictionary node under them, special keys included. */
const addressesOf = (trees: Record<string, RawTree>): Address[] => {
  const addresses: Address[] = [];
  for (const name of Object.keys(trees)) {
    const root = trees[name];
    if (root === undefined) continue;
    const walk = ({ node, segments }: { node: RawTree; segments: string[] }): void => {
      addresses.push(addressOf({ layer: name, segments: segments }));
      for (const key of Object.keys(node)) {
        const child = node[key];
        if (isDictionary(child)) walk({ node: child, segments: [...segments, key] });
      }
    };
    walk({ node: root, segments: [] });
  }
  return addresses;
};

interface DumpEntry {
  address: [string, string[]];
  closure: unknown;
  keys: string[];
  anchors: string[];
  reads: Array<{ key: string; value: unknown; statuses: string[] }>;
  refines: unknown;
}

/** The measured dump of one address: closure, keys, anchors, the
 * reads of every member key plus `refines` with their status walks,
 * and the refinement entries. */
const dumpAddress = ({ space, address }: { space: Space; address: Address }): DumpEntry => {
  const [layer, path] = address;
  const segments = path.map((segment) => segment as string);
  const keys = space.keys({ layer, path });
  const reads = [...keys, "refines"].map((key): DumpEntry["reads"][number] => {
    const scan: ReadObservation[] = [];
    const value = space.read({ layer, path, key, scan });
    return { key, value: plain(value), statuses: scan.map((observation) => observation.status) };
  });
  return {
    address: [layer, segments],
    closure: space.closure({ layer, path }).map((source) => [source[0], source[1].map((segment) => segment as string)]),
    keys,
    anchors: space.anchorsAt({ layer, path }),
    reads,
    refines: space.refinesAt({ layer, path }).map((entry) => plain(entry)),
  };
};

/** A dump comparable across assembly orders: entries serialized,
 * sorted by address. */
const serializeDump = (dump: DumpEntry[]): string =>
  dump
    .map((entry) => JSON.stringify(entry))
    .sort()
    .join("\n");

// ---- the mutation engine ------------------------------------------------------

interface Mutation {
  id: string;
  obligation: string;
  file: "space.ts" | "desugaring.ts";
  find: string;
  replace: string;
}

const domainDirectory = path.resolve(import.meta.dirname, "../../src/domain");

/** Load a wrong kernel: the source patched at exactly one place,
 * its relative imports rewritten to the repository's modules (the
 * compiler's classes keep their identity), imported from a fresh
 * temporary directory. */
const loadPatchedDomain = async (mutation: Mutation): Promise<Domain> => {
  const source = fs.readFileSync(path.join(domainDirectory, mutation.file), "utf8");
  const occurrences = source.split(mutation.find).length - 1;
  if (occurrences !== 1) {
    throw new Error("mutation " + mutation.id + ": find occurs " + occurrences + " times, expected exactly 1");
  }
  const patched = source
    .replace(mutation.find, mutation.replace)
    .replace(
      /from "\.\/([A-Za-z]+)\.ts"/g,
      (_all: string, name: string) => 'from "' + pathToFileURL(path.join(domainDirectory, name + ".ts")).href + '"',
    );
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "layered-spec-"));
  const file = path.join(directory, mutation.file);
  fs.writeFileSync(file, patched);
  const moduleUrl = pathToFileURL(file).href;
  if (mutation.file === "space.ts") {
    const module = (await import(moduleUrl)) as typeof import("../../src/domain/space.ts");
    return { makeSpace: module.makeSpace, desugaring: realDomain.desugaring };
  }
  const module = (await import(moduleUrl)) as typeof import("../../src/domain/desugaring.ts");
  return { makeSpace: realDomain.makeSpace, desugaring: module };
};

const mutations: Mutation[] = [
  {
    id: "O1-scalar-as-node",
    obligation: "O1",
    file: "space.ts",
    find: "    return isDictionary(node) ? node : null;",
    replace: "    return node as RawTree;",
  },
  {
    id: "O2-last-is-own",
    obligation: "O2",
    file: "space.ts",
    find: "    const ownAddress = base[0];",
    replace: "    const ownAddress = base[base.length - 1];",
  },
  {
    id: "O3-no-dedup",
    obligation: "O3",
    file: "space.ts",
    find: "    if (seen.has(key)) return;",
    replace: "",
  },
  {
    id: "O4-parents-reexpanded",
    obligation: "O4",
    file: "space.ts",
    find: [
      "    for (const baseAddress of base.slice(1)) {",
      "      const key = addressKey({ layer: baseAddress[0], path: baseAddress[1] });",
      "      if (!seen.has(key)) {",
      "        seen.add(key);",
      "        output.push(baseAddress);",
      "      }",
      "    }",
    ].join("\n"),
    replace: [
      "    for (const baseAddress of base.slice(1)) {",
      "      const key = addressKey({ layer: baseAddress[0], path: baseAddress[1] });",
      "      if (!seen.has(key)) {",
      "        seen.add(key);",
      "        output.push(baseAddress);",
      "        for (const entry of this.refinesAt({ layer: baseAddress[0], path: baseAddress[1] })) {",
      "          this.pushEntryTarget({ entry, holder: baseAddress, output, seen, address: baseAddress });",
      "        }",
      "      }",
      "    }",
    ].join("\n"),
  },
  {
    id: "O5-guard-off",
    obligation: "O5",
    file: "space.ts",
    find: "    if (this.frames.has(key)) {",
    replace: '    if (this.frames.has(key) && key === "\\u0000never") {',
  },
  {
    id: "O6-shortest-first",
    obligation: "O6",
    file: "space.ts",
    find: "    for (let prefixLength = holderPath.length; prefixLength >= 0; prefixLength--) {",
    replace: "    for (let prefixLength = 0; prefixLength <= holderPath.length; prefixLength++) {",
  },
  {
    id: "O7-no-anchor-dedup",
    obligation: "O7",
    file: "space.ts",
    find: "      if (!anchors.includes(anchor)) anchors.push(anchor);",
    replace: "      anchors.push(anchor);",
  },
  {
    id: "O8-transparent-erased",
    obligation: "O8",
    file: "space.ts",
    find: '      const status: ReadStatus = node !== null && key in node ? "transparent" : "absent";',
    replace: '      const status: ReadStatus = "absent";',
  },
  {
    id: "O10-shadow-off",
    obligation: "O10",
    file: "space.ts",
    find: [
      "    for (const source of this.closure({ layer: view[0], path: view[1] })) {",
      "      const sourceKey = addressKey({ layer: source[0], path: source[1] });",
      "      if (!seen.has(sourceKey)) {",
      "        seen.add(sourceKey);",
      "        output.push(source);",
      "      }",
      "    }",
    ].join("\n"),
    replace: "",
  },
  {
    id: "O11-first-node-only",
    obligation: "O11",
    file: "space.ts",
    find: [
      "        for (const key of Object.keys(node)) {",
      "          if (!(SPECIAL_KEYS as readonly string[]).includes(key) && !seen.has(key)) {",
      "            seen.add(key);",
      "            collected.push(key);",
      "          }",
      "        }",
    ].join("\n"),
    replace: [
      "        for (const key of Object.keys(node)) {",
      "          if (!(SPECIAL_KEYS as readonly string[]).includes(key) && !seen.has(key)) {",
      "            seen.add(key);",
      "            collected.push(key);",
      "          }",
      "        }",
      "        break;",
    ].join("\n"),
  },
  {
    id: "O12-no-copy-dedup",
    obligation: "O12",
    file: "desugaring.ts",
    find: "    if (!refinements.some((existing) => entriesEqual({ first: existing, second: entry }))) {",
    replace: "              if (true) {",
  },
  {
    id: "O13-reversed-order",
    obligation: "O13",
    file: "desugaring.ts",
    find: "  return order;",
    replace: "  return order.slice().reverse();",
  },
  {
    id: "O14a-no-normalization",
    obligation: "O14",
    file: "space.ts",
    find: [
      "    const sources = this.closure({ layer: target[0], path: target[1] });",
      "    return sources.length > 0 ? (sources[0] ?? null) : null;",
    ].join("\n"),
    replace: [
      "    const sources = this.closure({ layer: target[0], path: target[1] });",
      "    return null;",
    ].join("\n"),
  },
  {
    id: "O14b-target-without-raw",
    obligation: "O14",
    file: "space.ts",
    find: [
      "    const sources = this.closure({ layer: target[0], path: target[1] });",
      "    return sources.length > 0 ? (sources[0] ?? null) : null;",
    ].join("\n"),
    replace: [
      "    const sources = this.closure({ layer: target[0], path: target[1] });",
      "    return target;",
    ].join("\n"),
  },
  {
    id: "O16-tainted-memoized",
    obligation: "O16",
    file: "space.ts",
    find: "    if (!frame.tainted) {",
    replace: "    if (true) {",
  },
  {
    id: "O17-taint-erased",
    obligation: "O17",
    file: "space.ts",
    find: "      if (frame !== undefined) frame.tainted = true;\n",
    replace: "",
  },
  {
    id: "O18-no-inheritance",
    obligation: "O18",
    file: "space.ts",
    find: "    for (const dependency of dependencies) parentFrame.dependencies.add(dependency);\n",
    replace: "",
  },
  {
    id: "C7-loose-prefix",
    obligation: "C7",
    file: "space.ts",
    find: "  return dependency.startsWith(event.key + KEY_SEPARATOR) || dependency === event.key + KEY_TERMINATOR;",
    replace: "  return dependency.startsWith(event.key);",
  },
  {
    id: "C7-root-blind",
    obligation: "C7",
    file: "space.ts",
    find: "  if (event.pathLength === 0) return dependency.startsWith(event.key);",
    replace: "  if (event.pathLength === 0) return false;",
  },
  {
    id: "T1-last-wins",
    obligation: "T1",
    file: "space.ts",
    find: [
      "    for (const [sourceLayer, sourcePath] of this.closure({ layer, path })) {",
      "      const node = this.raw({ layer: sourceLayer, path: sourcePath });",
      "      if (node !== null && key in node) {",
      "        const raw = node[key];",
    ].join("\n"),
    replace: [
      "    for (const [sourceLayer, sourcePath] of this.closure({ layer, path }).slice().reverse()) {",
      "      const node = this.raw({ layer: sourceLayer, path: sourcePath });",
      "      if (node !== null && key in node) {",
      "        const raw = node[key];",
    ].join("\n"),
  },
  {
    id: "T2-base-leak",
    obligation: "T2",
    file: "space.ts",
    find: "      for (const [parentLayer, parentPath] of this.closure({ layer, path: path.slice(0, -1) })) {",
    replace: [
      "      for (const parentLayer of Object.keys(this.layers)) {",
      "        const parentPath = path.slice(0, -1);",
    ].join("\n"),
  },
  {
    id: "T3-null-skipped",
    obligation: "T3",
    file: "space.ts",
    find: "          if (!(SPECIAL_KEYS as readonly string[]).includes(key) && !seen.has(key)) {",
    replace: "          if (!(SPECIAL_KEYS as readonly string[]).includes(key) && !seen.has(key) && node[key] !== null) {",
  },
];

/** The plain source key of an address: layer and segments joined by
 * the unit separator. */
const sourceKeyOf = ({ layer, segments }: { layer: string; segments: readonly string[] }): string =>
  layer + "\u0001" + segments.join("\u0001");

/** The closure sources of an address that carry the key, as plain
 * source keys, in closure order. */
const providersOf = ({ space, layer, segments, key }: { space: Space; layer: string; segments: readonly string[]; key: string }): string[] => {
  const providers: string[] = [];
  for (const source of space.closure({ layer: asLayerName(layer), path: asLayerPath(segments) })) {
    const node = space.raw({ layer: source[0], path: source[1] });
    if (node !== null && key in node) {
      providers.push(sourceKeyOf({ layer: source[0], segments: source[1].map((segment) => segment as string) }));
    }
  }
  return providers;
};

/** The provider pairs comparable with nobody: neither belongs to the
 * closure of the other (the specificity order decides the rest). */
const incomparablePairCount = ({ providers, comparable }: { providers: string[]; comparable: (args: { first: string; second: string }) => boolean }): number => {
  let count = 0;
  for (let first = 0; first < providers.length; first++) {
    for (let second = first + 1; second < providers.length; second++) {
      const one = providers[first];
      const two = providers[second];
      if (one === undefined || two === undefined) continue;
      if (!comparable({ first: one, second: two })) count++;
    }
  }
  return count;
};

/** The posterity of a removed layer: every layer that transitively
 * depends on it (T2). */
const posterityOf = ({ removed, children }: { removed: string; children: Map<string, string[]> }): Set<string> => {
  const out = new Set<string>([removed]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const removedName of [...out]) {
      for (const child of children.get(removedName) ?? []) {
        if (!out.has(child)) {
          out.add(child);
          grew = true;
        }
      }
    }
  }
  return out;
};

/** The first key a growth step lost: a key of the previous prefix
 * missing from the current one (T3), empty when the step is
 * monotone. */
const firstLostKey = ({ previousKeys, currentKeys }: { previousKeys: Map<string, string[]>; currentKeys: Map<string, string[]> }): string => {
  for (const [key, keys] of previousKeys) {
    const now = currentKeys.get(key);
    if (now === undefined) continue;
    if (!keys.every((member) => now.includes(member))) return key + ": " + JSON.stringify(keys) + " lost under " + JSON.stringify(now);
  }
  return "";
};

// ---- the run -----------------------------------------------------------------

const kitObligations = makeKit();
for (const obligation of obligations) {
  try {
    obligation.run({ kit: kitObligations, domain: realDomain });
  } catch (error) {
    kitObligations.isTrue({ name: obligation.id + ": the properties ran to completion", ok: false, detail: String(error) });
  }
}
console.log(
  "obligations: " + (kitObligations.passed + kitObligations.failed) + " properties, " +
    kitObligations.passed + " passed, " + kitObligations.failed + " failed",
);

// ---- the corpus passes -------------------------------------------------------

const corpusDirectory = process.argv[2] ?? "formalisms";
const kitCorpus = makeKit();
const kitTheorems = makeKit();
let corpusSkipped = false;
let censusLine = "census: SKIPPED";
let theoremsLine = "theorems: SKIPPED";

if (!fs.existsSync(corpusDirectory)) {
  corpusSkipped = true;
  console.log("corpus: SKIPPED - no corpus directory at " + corpusDirectory);
  console.log("  (the corpus of item 10 is merged: a skipped corpus pass is a regression)");
} else {
  const trees = assembleCorpus(corpusDirectory);
  const files = corpusLayerFiles(corpusDirectory).length;
  const space = makeSpace(trees);
  const addresses = addressesOf(trees);
  const dump = addresses.map((address) => dumpAddress({ space: space, address: address }));
  const reads = dump.reduce((total, entry) => total + entry.reads.length, 0);

  // The worked example of the specification (section 12): the
  // diamond. The weight of e2 arrives by the second way - the unit
  // default of unit-weighted-hypergraph, carried by the re-rooting,
  // not by the crossed record of bipartite-digraph.
  if (trees["wb1"] !== undefined && trees["unit-weighted-hypergraph"] !== undefined) {
    const diamond = readPlain({ space: space, layer: "wb1", segments: ["arcsAB", "e2"], key: "weight" });
    kitCorpus.equal({
      name: "corpus: the diamond reads the inherited weight (section 12)",
      actual: diamond.value,
      expected: 1,
    });
    kitCorpus.equal({
      name: "corpus: the diamond's provider is the unit default, reached by the second way",
      actual: diamond.statuses,
      expected: ["absent", "absent", "absent", "absent", "absent", "absent", "provides"],
    });
    const closure = closureList({ space: space, layer: "wb1", segments: ["arcsAB", "e2"] });
    const crossed = closure.findIndex((entry) => entry[0] === "bipartite-digraph" && entry[1].join("/") === "specification/arcAB_type");
    const unit = closure.findIndex((entry) => entry[0] === "unit-weighted-hypergraph" && entry[1].join("/") === "edge_type");
    kitCorpus.isTrue({
      name: "corpus: the crossed record of the first way arrives at the head of the chain (O2)",
      ok: crossed === 1 && unit > crossed,
      detail: "crossed at " + crossed + ", unit default at " + unit,
    });
  } else {
    kitCorpus.isTrue({
      name: "corpus: the diamond layers are present (section 12)",
      ok: false,
      detail: "wb1 or unit-weighted-hypergraph missing from the assembled corpus",
    });
  }

  // Concreteness (O14, corpus form): every source of every measured
  // closure is a concrete node.
  {
    let concrete = true;
    let firstLeak = "";
    for (const entry of dump) {
      const closure = space.closure({ layer: asLayerName(entry.address[0]), path: asLayerPath(entry.address[1]) });
      for (const source of closure) {
        if (space.raw({ layer: source[0], path: source[1] }) === null) {
          concrete = false;
          firstLeak = entry.address[0] + "::" + entry.address[1].join("/") + " cites " + source[0] + "::" + source[1].map((segment) => segment as string).join("/");
          break;
        }
      }
      if (!concrete) break;
    }
    kitCorpus.isTrue({
      name: "corpus: every source of every closure is concrete (O14)",
      ok: concrete,
      detail: firstLeak,
    });
  }

  // Deduplication (O3, O7, corpus form): no closure or anchor list
  // repeats an entry.
  {
    let dedup = true;
    let firstRepeat = "";
    for (const entry of dump) {
      const closureKeys = new Set(entry.closure as Array<[string, string[]]>);
      if (closureKeys.size !== (entry.closure as Array<[string, string[]]>).length) {
        dedup = false;
        firstRepeat = "closure of " + entry.address[0] + "::" + entry.address[1].join("/");
        break;
      }
      const anchorSet = new Set(entry.anchors);
      if (anchorSet.size !== entry.anchors.length) {
        dedup = false;
        firstRepeat = "anchors of " + entry.address[0] + "::" + entry.address[1].join("/");
        break;
      }
    }
    kitCorpus.isTrue({
      name: "corpus: no closure or anchor list repeats an entry (O3, O7)",
      ok: dedup,
      detail: firstRepeat,
    });
  }

  // The confluence census (T1, corpus form): counts, per address and
  // member key, the sources of the closure that carry the key and
  // are comparable with nobody (neither belongs to the closure of
  // the other - the specificity order of section 3). Those pairs
  // are decided by the DECLARED order alone; the answers must not
  // depend on the assembly, which the permutation pass measures.
  // The census itself is the measurement, the property it carries
  // is the permutation identity below.
  {
    const closureSets = new Map<string, Set<string>>();
    for (const entry of dump) {
      const key = sourceKeyOf({ layer: entry.address[0], segments: entry.address[1] });
      const set = new Set<string>();
      for (const source of space.closure({ layer: asLayerName(entry.address[0]), path: asLayerPath(entry.address[1]) })) {
        set.add(sourceKeyOf({ layer: source[0], segments: source[1].map((segment) => segment as string) }));
      }
      closureSets.set(key, set);
    }
    const comparable = ({ first, second }: { first: string; second: string }): boolean =>
      (closureSets.get(first)?.has(second) ?? false) || (closureSets.get(second)?.has(first) ?? false);
    let multiProviderKeys = 0;
    let incomparablePairs = 0;
    for (const address of addresses) {
      const keys = space.keys({ layer: address[0], path: address[1] });
      for (const key of keys) {
        const providers = providersOf({ space, layer: address[0], segments: address[1], key });
        if (providers.length < 2) continue;
        multiProviderKeys++;
        incomparablePairs += incomparablePairCount({ providers, comparable });
      }
    }
    censusLine =
      "census: " + multiProviderKeys + " keys with multiple providers, " +
      incomparablePairs + " incomparable pairs (decided by the declared order; the permutation pass measures the stability)";
  }

  // The permutations (O16, corpus form): the same corpus assembled
  // under three other insertion orders answers identically, address
  // by address.
  {
    const reference = serializeDump(dump);
    const orders: Array<[string, (names: string[]) => string[]]> = [
      ["reversed", (names) => [...names].reverse()],
      ["stride-7", (names) => names.filter((_, index) => index % 7 === 0).concat(names.filter((_, index) => index % 7 !== 0))],
      ["rotated", (names) => [...names.slice(Math.floor(names.length / 2)), ...names.slice(0, Math.floor(names.length / 2))]],
    ];
    for (const [label, order] of orders) {
      const names = order(Object.keys(trees));
      const permutedTrees: Record<string, RawTree> = {};
      for (const name of names) permutedTrees[name] = trees[name] as RawTree;
      const permutedSpace = makeSpace(permutedTrees);
      const permutedDump = addressesOf(permutedTrees).map((address) => dumpAddress({ space: permutedSpace, address: address }));
      kitCorpus.equal({
        name: "corpus: the " + label + " assembly answers identically (O16)",
        actual: serializeDump(permutedDump),
        expected: reference,
      });
    }
  }

  // The desugaring no-op (O12, corpus form): the corpus carries zero
  // implicits (measured), so the pass rewrites nothing - and a
  // second pass rewrites nothing either.
  {
    const before = snapshotTrees(trees);
    desugarSpace(space);
    kitCorpus.equal({
      name: "corpus: the desugaring pass rewrites nothing over the corpus (O12)",
      actual: snapshotTrees(trees),
      expected: before,
    });
    desugarSpace(space);
    kitCorpus.equal({
      name: "corpus: the second desugaring pass rewrites nothing either (O12)",
      actual: snapshotTrees(trees),
      expected: before,
    });
  }

  // Conservativity (T2, corpus form): removing a layer of the
  // tutorial tree - with its whole posterity, the layers that depend
  // on it - never changes the answers of the layers that stay.
  // Monotonicity (T3, corpus form): growing the same tree in
  // topological order never removes a key of an observed address.
  {
    const tutorialDirectory = path.join(corpusDirectory, "tutorial");
    if (!fs.existsSync(tutorialDirectory)) {
      kitTheorems.isTrue({
        name: "theorems: the tutorial tree is present",
        ok: false,
        detail: "no tutorial directory under " + corpusDirectory,
      });
    } else {
      const tutorial = assembleCorpus(tutorialDirectory);
      const names = Object.keys(tutorial);
      const dependencies = new Map<string, string[]>();
      for (const name of names) {
        const depends = new Set<string>();
        const walk = (value: unknown): void => {
          if (value instanceof LayerReference) depends.add(value.layer);
          else if (value instanceof PathReference) depends.add(value.anchor);
          else if (Array.isArray(value)) value.forEach(walk);
          else if (isDictionary(value)) for (const key of Object.keys(value)) walk((value as Record<string, unknown>)[key]);
        };
        walk(tutorial[name]);
        dependencies.set(name, [...depends].filter((target) => target in tutorial && target !== name));
      }
      const fullSpace = makeSpace(tutorial);
      const fullAddresses = addressesOf(tutorial);
      const dumpOf = (subset: Record<string, RawTree>): string =>
        serializeDump(addressesOf(subset).map((address) => dumpAddress({ space: makeSpace(subset), address })));
      const dumpOfShared = (subsetNames: readonly string[]): string =>
        serializeDump(
          fullAddresses
            .filter((address) => subsetNames.includes(address[0] as string))
            .map((address) => dumpAddress({ space: fullSpace, address: address })),
        );

      // T2: one removal per layer, with the posterity.
      const children = new Map<string, string[]>(names.map((name) => [name, []]));
      for (const name of names) {
        for (const dependency of dependencies.get(name) ?? []) {
          children.get(dependency)?.push(name);
        }
      }
      let removalsPreserved = 0;
      for (const name of names) {
        const removed = posterityOf({ removed: name, children });
        const staying = names.filter((layer) => !removed.has(layer));
        if (staying.length === 0) continue;
        const stayingTrees: Record<string, RawTree> = {};
        for (const layer of staying) stayingTrees[layer] = tutorial[layer] as RawTree;
        kitTheorems.equal({
          name: "theorems: removing " + name + " (with its posterity) preserves every answer (T2)",
          actual: dumpOf(stayingTrees),
          expected: dumpOfShared(staying),
        });
        removalsPreserved++;
      }

      // T3: the growth series in topological order.
      const order: string[] = [];
      const placed = new Set<string>();
      const place = (name: string): void => {
        if (placed.has(name)) return;
        placed.add(name);
        for (const dependency of dependencies.get(name) ?? []) place(dependency);
        order.push(name);
      };
      for (const name of names) place(name);
      let growthSteps = 0;
      let previousKeys = new Map<string, string[]>();
      for (let count = 1; count <= order.length; count++) {
        const grownTrees: Record<string, RawTree> = {};
        for (const name of order.slice(0, count)) grownTrees[name] = tutorial[name] as RawTree;
        const grownSpace = makeSpace(grownTrees);
        const currentKeys = new Map<string, string[]>();
        for (const address of addressesOf(grownTrees)) {
          const segments = address[1].map((segment) => segment as string);
          const key = address[0] + "|" + segments.join("/");
          currentKeys.set(key, keyList({ space: grownSpace, layer: address[0], segments }));
        }
        if (count > 1) {
          const firstLoss = firstLostKey({ previousKeys, currentKeys });
          kitTheorems.isTrue({
            name: "theorems: growing to " + count + " layers keeps every key (T3)",
            ok: firstLoss === "",
            detail: firstLoss,
          });
          growthSteps++;
        }
        previousKeys = currentKeys;
      }

      theoremsLine =
        "theorems: T2 " + removalsPreserved + " removals preserved, T3 " + growthSteps + " growth steps monotone, " +
        kitTheorems.passed + " properties, " + kitTheorems.failed + " failed";
    }
  }

  console.log(
    "corpus: " + files + " layer files parsed and assembled into " +
      Object.keys(trees).length + " layers, " + addresses.length + " addresses measured, " +
      reads + " reads measured",
  );
}

// ---- the mutation pass --------------------------------------------------------

let caught = 0;
const missed: string[] = [];
const kitMutations = makeKit();
const obligationsById = new Map(obligations.map((obligation) => [obligation.id, obligation]));
for (const mutation of mutations) {
  const obligation = obligationsById.get(mutation.obligation);
  if (obligation === undefined) {
    missed.push(mutation.id + " (no such obligation)");
    continue;
  }
  try {
    const domain = await loadPatchedDomain(mutation);
    const kit = makeKit();
    try {
      obligation.run({ kit, domain });
    } catch {
      kit.isTrue({ name: "the properties ran to completion under " + mutation.id, ok: false, detail: "threw" });
    }
    if (kit.failed > 0) {
      caught++;
    } else {
      missed.push(mutation.id);
    }
  } catch (error) {
    missed.push(mutation.id + " (load failed: " + String(error) + ")");
  }
}
kitMutations.isTrue(
  missed.length === 0
    ? { name: "mutations: every deliberately wrong kernel is caught", ok: true }
    : {
        name: "mutations: every deliberately wrong kernel is caught",
        ok: false,
        detail: "missed: " + missed.join(", "),
      },
);
console.log("mutations: " + mutations.length + " wrong kernels, " + caught + " caught, " + missed.length + " missed");

// ---- the report ---------------------------------------------------------------

const passed = kitObligations.passed + kitCorpus.passed + kitTheorems.passed + kitMutations.passed;
const failed = kitObligations.failed + kitCorpus.failed + kitTheorems.failed + kitMutations.failed;
const failures = [
  ...kitObligations.failures,
  ...kitCorpus.failures,
  ...kitTheorems.failures,
  ...kitMutations.failures,
];
if (censusLine !== "census: SKIPPED") console.log(censusLine);
if (theoremsLine !== "theorems: SKIPPED") console.log(theoremsLine);
if (failures.length > 0) {
  console.log("failures:");
  for (const failure of failures) console.log("  - " + failure.replace(/\n {2}/g, "\n    "));
}
console.log("passed: " + passed + ", failed: " + failed);
if (failed > 0 || corpusSkipped) process.exitCode = 1;