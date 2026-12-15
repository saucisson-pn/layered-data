// The space kernel harness (rebuild plan item 13).
//
// Runs under bare Node with native type stripping and imports the
// domain directly - the invariant the verification chain replays.
// It is an entry point: it writes its report to stdout and exits
// nonzero on any failure.
//
//   node harnesses/space/harness.ts [corpus-directory] [oracle-directory]
//
// The corpus directory defaults to formalisms (the corpus of item
// 10); when absent the corpus pass is SKIPPED, loudly - never a
// complacent green. The oracle directory is the original
// repository's src/domain (the behavioral reference of the rebuild
// charter): when given, the same assembled corpus feeds both kernels
// and the harness compares closures, keys, anchors and reads
// address by address - the conformance measurements C1 to C4 of the
// specification. The oracle pass is content, not a gate: it is
// skipped, loudly, when the directory is absent, and CI runs the
// chain without it.

import * as fs from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";

import { asLayerName, asLayerPath, flatAddressKey } from "../../src/domain/identifiers.ts";
import { AddressView, PathReference, LayerReference, type Address, type RawTree, type RawValue, isDictionary } from "../../src/domain/addresses.ts";
import { REFINES_KEY } from "../../src/domain/specialKeys.ts";
import { parseLanguage } from "../../src/domain/language/parser.ts";
import { compileLanguage } from "../../src/domain/language/compiler.ts";
import { expandCitations } from "../../src/domain/language/citations.ts";
import { Space, makeSpace, type ReadObservation } from "../../src/domain/space.ts";

// ---- the assertion kit ----------------------------------------------------

let passed = 0;
let failed = 0;
const failures: string[] = [];

const report = ({
  name,
  ok,
  detail,
}: {
  name: string;
  ok: boolean;
  detail?: string | undefined;
}): void => {
  if (ok) {
    passed++;
    return;
  }
  failed++;
  failures.push(name + (detail === undefined ? "" : "\n  " + detail));
};

const equal = ({ name, actual, expected }: { name: string; actual: unknown; expected: unknown }): void => {
  const actualText = JSON.stringify(actual);
  const expectedText = JSON.stringify(expected);
  report({
    name,
    ok: actualText === expectedText,
    detail: actualText === expectedText ? undefined : "actual " + actualText + "\n  expected " + expectedText,
  });
};

const isTrue = ({ name, ok, detail }: { name: string; ok: boolean; detail?: string }): void => {
  report({ name, ok, detail: ok ? undefined : (detail ?? "expected the assertion to hold") });
};

// ---- assembly helpers -----------------------------------------------------

/** Brand an address at the harness boundary. */
const brandAddress = ({ layer, segments }: { layer: string; segments: readonly string[] }): Address => [asLayerName(layer), asLayerPath(segments)];

/** Compile .ld sources into the layer trees the kernel reads,
 * citations expanded; the diagnostics must be empty or the harness
 * refuses the fixture. */
/** The mismatch report stops at this many entries - enough to
 * diagnose, bounded so a divergent oracle cannot flood the log. */
const MISMATCH_REPORT_CAP = 10;

const assemble = (source: string): Record<string, RawTree> => {
  const parsed = parseLanguage({ source });
  if (parsed.diagnostics.length > 0) {
    throw new Error("fixture diagnostics: " + JSON.stringify(parsed.diagnostics));
  }
  const compiled = compileLanguage({ layers: parsed.layers });
  return expandCitations({ layerTrees: compiled.layers, declarations: compiled.declarations });
};

/** Normalize a read of THIS kernel to plain comparable data: a view
 * is its [layer, path] pair, a reference its structure, a raw tree
 * a plain dictionary. */
const plain = (value: RawValue | AddressView | null): unknown => {
  if (value instanceof AddressView) return { view: [value.layer, value.path] };
  if (value instanceof PathReference) return { reference: [value.anchor, value.path, value.major] };
  if (value instanceof LayerReference) return { layerReference: [value.layer, value.major] };
  if (isDictionary(value)) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value)) out[key] = plain(value[key] ?? null);
    return out;
  }
  if (Array.isArray(value)) return value.map((item) => plain(item));
  return value;
};

/** A read, normalized to plain data, with its scan. */
const readPlain = ({ space, layer, segments, key }: { space: Space; layer: string; segments: readonly string[]; key: string }): { value: unknown; statuses: string[] } => {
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

// ---- dedicated spaces -----------------------------------------------------

{
  // The closure order (O2), the first-wins read, and the member keys.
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
  const space = makeSpace({ trees: trees });
  equal({
    name: "closure: the own node, then the refinement chain (O2)",
    actual: closureList({ space: space, layer: "dc", segments: ["places"] }),
    expected: [
      ["dc", ["places"]],
      ["db", ["places"]],
      ["da", ["places"]],
    ],
  });
  equal({
    name: "read: the own layer wins over the chain (first-wins)",
    actual: readPlain({ space: space, layer: "dc", segments: ["places"], key: "size" }).value,
    expected: 3,
  });
  equal({
    name: "read: the chain provides what the own layer does not",
    actual: readPlain({ space: space, layer: "dc", segments: ["places"], key: "color" }).value,
    expected: "red",
  });
  equal({
    name: "read: the layer root inherits through the whole chain",
    actual: readPlain({ space: space, layer: "dc", segments: [], key: "weight" }).value,
    expected: 7,
  });
  equal({
    name: "keys: closure order, first-wins (O3)",
    actual: keyList({ space: space, layer: "dc", segments: ["places"] }),
    expected: ["size", "color"],
  });
}

{
  // The observable statuses (O8): provides, transparent, absent, in
  // the walk order of the closure.
  const trees = assemble([
    "layer ta",
    "  abstract slot",
    "  value = 1",
    "",
    "layer tb refines @ta",
  ].join("\n"));
  const space = makeSpace({ trees: trees });
  const transparent = readPlain({ space: space, layer: "tb", segments: [], key: "slot" });
  equal({ name: "read: the abstract slot is transparent, never an answer", actual: transparent.value, expected: null });
  equal({
    name: "statuses: absent on the own layer, transparent on the chain (O8)",
    actual: transparent.statuses,
    expected: ["absent", "transparent"],
  });
  const provides = readPlain({ space: space, layer: "tb", segments: [], key: "value" });
  equal({ name: "read: the chain provides", actual: provides.value, expected: 1 });
  equal({ name: "statuses: the walk stops at the first provider", actual: provides.statuses, expected: ["absent", "provides"] });
  equal({
    name: "statuses: every source reports absent when nobody knows the key",
    actual: readPlain({ space: space, layer: "tb", segments: [], key: "nothing" }).statuses,
    expected: ["absent", "absent"],
  });
}

{
  // Late binding (O6): a reference is resolved at read time, in the
  // reading layer - its target may be posited lower in the stack.
  // The origin layer knows no anchor for it: the reference stays
  // unresolved there, recorded, never fatal.
  const trees = assemble([
    "layer lroot",
    "  point = @lchild/missing",
    "",
    "layer lchild refines @lroot",
    "  extend missing",
    "    found = 9",
  ].join("\n"));
  const inChain = makeSpace({ trees: trees });
  equal({
    name: "late binding: the reading layer resolves the chain member's reference (O6)",
    actual: readPlain({ space: inChain, layer: "lchild", segments: [], key: "point" }).value,
    expected: { view: ["lchild", ["missing"]] },
  });
  equal({
    name: "late binding: the origin layer has no such anchor - the reference is unresolved",
    actual: readPlain({ space: inChain, layer: "lroot", segments: [], key: "point" }).value,
    expected: null,
  });
}

{
  // Root anchors (specification section 4.2): a layer of the reading
  // chain stays in the current view; a scalar target ends the
  // resolution on its value; an anchor nobody declares is
  // unresolved - never fatal, never a guess.
  const trees = assemble([
    "layer fa",
    "  holder",
    "    chain-scalar = @fa/leaf",
    "    chain-view = @fa/box",
    "    foreign = @fother/leaf",
    "  leaf = 11",
    "  box",
    "    x = 1",
    "",
    "layer fb refines @fa",
    "",
    "layer fother",
    "  leaf = 42",
  ].join("\n"));
  const space = makeSpace({ trees: trees });
  equal({
    name: "root anchor: a chain layer resolves in the current view - a scalar ends on its value",
    actual: readPlain({ space: space, layer: "fb", segments: ["holder"], key: "chain-scalar" }).value,
    expected: 11,
  });
  equal({
    name: "root anchor: a dictionary target is reached as a view of the reading layer",
    actual: readPlain({ space: space, layer: "fb", segments: ["holder"], key: "chain-view" }).value,
    expected: { view: ["fb", ["box"]] },
  });
  equal({
    name: "root anchor: an anchor nobody declares is unresolved",
    actual: readPlain({ space: space, layer: "fb", segments: ["holder"], key: "foreign" }).value,
    expected: null,
  });
}

{
  // Re-rooting (specification section 4.3): a member inherited from
  // another layer resolves its entries in the READING layer - the
  // mechanism that carries a specific field down its whole
  // refinement chain. The miniature diamond: da3 fixes weight to 5
  // where da2 still reads 1 from da1.
  const trees = assemble([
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
  ].join("\n"));
  const space = makeSpace({ trees: trees });
  equal({
    name: "re-rooting: the inherited arc reads the reading layer's edge_type (4.3)",
    actual: readPlain({ space: space, layer: "da3", segments: ["arcs", "a1"], key: "weight" }).value,
    expected: 5,
  });
  equal({
    name: "re-rooting: the same member in its own layer reads its own chain",
    actual: readPlain({ space: space, layer: "da2", segments: ["arcs", "a1"], key: "weight" }).value,
    expected: 1,
  });
  const closure = closureList({ space: space, layer: "da3", segments: ["arcs", "a1"] });
  const ownEdge = closure.findIndex((address) => address[0] === "da3" && address[1].join("/") === "edge_type");
  const inheritedEdge = closure.findIndex((address) => address[0] === "da2" && address[1].join("/") === "edge_type");
  isTrue({
    name: "closure: the re-rooted edge_type of the reading layer precedes the generic one (O2)",
    ok: ownEdge >= 0 && inheritedEdge >= 0 && ownEdge < inheritedEdge,
    detail: "own at " + ownEdge + ", inherited at " + inheritedEdge,
  });
}

{
  // Anchors (O7): the ordered union of the closure's sources - the
  // last path segment, or the layer name at a root.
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
  const space = makeSpace({ trees: trees });
  equal({ name: "anchors: the layer names of the chain, in order (O7)", actual: anchorList({ space: space, layer: "ac", segments: [] }), expected: ["ac", "aa", "ab"] });
  equal({ name: "anchors: the last segment of the closure's sources", actual: anchorList({ space: space, layer: "ac", segments: ["box"] }), expected: ["box"] });
  equal({
    name: "anchors: a scalar member is never a node - its closure is empty (O1)",
    actual: anchorList({ space: space, layer: "ac", segments: ["box", "one"] }),
    expected: [],
  });
}

{
  // Unions (specification section 7): a collection whose refines
  // designates other collections - the pushed view carries all the
  // concrete sources of its own closure (union shadow); membership
  // is the enumeration, the dedup is first-wins (O10).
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
  const space = makeSpace({ trees: trees });
  equal({
    name: "union: the designated view carries its whole chain - the shadow (7)",
    actual: closureList({ space: space, layer: "u3", segments: ["bundle"] }),
    expected: [
      ["u3", ["bundle"]],
      ["u2", ["items"]],
      ["u1", ["items"]],
    ],
  });
  equal({ name: "union: the members enumerate the sources, closure order (membership)", actual: keyList({ space: space, layer: "u3", segments: ["bundle"] }), expected: ["b", "a"] });
  equal({ name: "union: the members read through the closure", actual: readPlain({ space: space, layer: "u3", segments: ["bundle"], key: "b" }).value, expected: 2 });
  equal({ name: "union: the first winner provides (O10)", actual: readPlain({ space: space, layer: "u5", segments: ["bundle"], key: "a" }).value, expected: 1 });
  equal({ name: "union: an aliased key dedups under the first winner (O10)", actual: keyList({ space: space, layer: "u5", segments: ["bundle"] }), expected: ["a"] });
}

{
  // The cycle guard (O5): a re-entered closure returns an empty
  // list, the frames in progress are tainted, and a tainted result
  // is never memoized - on an immutable space the results stay
  // independent of call order (O16, C8).
  const source = [
    "layer ca refines @cb",
    "",
    "layer cb refines @ca",
    "  extend node",
    "    x = 1",
  ].join("\n");
  const spaceA = makeSpace({ trees: assemble(source) });
  equal({
    name: "cycle guard: the layer-level cycle yields its two layers, no more (O5)",
    actual: closureList({ space: spaceA, layer: "ca", segments: [] }),
    expected: [
      ["ca", []],
      ["cb", []],
    ],
  });
  isTrue({
    name: "cycle guard: the guard is recorded as a diagnostic, never thrown",
    ok: spaceA.diagnostics.some((diagnostic) => diagnostic.kind === "cycle-guard"),
  });
  isTrue({
    name: "cycle guard: a tainted frame is never memoized (O17)",
    ok: spaceA.memoSize() === 0,
    detail: "memo size " + spaceA.memoSize(),
  });
  const spaceB = makeSpace({ trees: assemble(source) });
  closureList({ space: spaceB, layer: "cb", segments: [] });
  closureList({ space: spaceB, layer: "ca", segments: [] });
  const spaceC = makeSpace({ trees: assemble(source) });
  closureList({ space: spaceC, layer: "ca", segments: [] });
  closureList({ space: spaceC, layer: "cb", segments: [] });
  equal({
    name: "cycle guard: the results never depend on call order (C8)",
    actual: [closureList({ space: spaceB, layer: "ca", segments: [] }), closureList({ space: spaceB, layer: "cb", segments: [] })],
    expected: [closureList({ space: spaceC, layer: "ca", segments: [] }), closureList({ space: spaceC, layer: "cb", segments: [] })],
  });
}

{
  // The memo journal and the write protocol (specification section
  // 10, conformance C7): an addition declares the added path (zero
  // invalidation), a value write declares the written node, and an
  // entry dies exactly when an event covers one of its
  // DEPENDENCIES - a closure that walked through places invalidates
  // with places, `places` never covers `places2` (specification
  // section 13).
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
  const space = makeSpace({ trees: assemble(source) });
  equal({
    name: "memo: the chained member reads through the walked path",
    actual: readPlain({ space: space, layer: "mchild", segments: ["vertices"], key: "color" }).value,
    expected: "red",
  });
  equal({ name: "memo: places2 is read before any event", actual: readPlain({ space: space, layer: "mbase", segments: ["places2"], key: "size" }).value, expected: 2 });
  isTrue({ name: "memo: the reads populated the journal's memo", ok: space.memoSize() > 0, detail: "memo size " + space.memoSize() });
  touchOf({ space: space, layer: "mchild", segments: ["brand-new"] });
  equal({
    name: "invalidation: an addition declares its path - zero invalidation (10)",
    actual: space.staleMemoKeys(),
    expected: [],
  });
  touchOf({ space: space, layer: "mbase", segments: ["places"] });
  const stale = space.staleMemoKeys();
  isTrue({
    name: "invalidation: a restructure of places invalidates the closure of vertices (13)",
    ok: stale.includes(flatAddressKey({ layer: asLayerName("mchild"), path: asLayerPath(["vertices"]) })),
    detail: "stale: " + JSON.stringify(stale),
  });
  isTrue({
    name: "invalidation: the layer roots survive - their dependencies are not covered",
    ok: !stale.includes(flatAddressKey({ layer: asLayerName("mchild"), path: asLayerPath([]) })) && !stale.includes(flatAddressKey({ layer: asLayerName("mbase"), path: asLayerPath([]) })),
    detail: "stale: " + JSON.stringify(stale),
  });
  isTrue({
    name: "invalidation: places never covers places2 - the prefix is exact",
    ok:
      !stale.includes(flatAddressKey({ layer: asLayerName("mchild"), path: asLayerPath(["places2"]) })) &&
      !stale.includes(flatAddressKey({ layer: asLayerName("mbase"), path: asLayerPath(["places2"]) })),
    detail: "stale: " + JSON.stringify(stale),
  });
  equal({
    name: "invalidation: the recomputed closure is the old one - the space did not change",
    actual: closureList({ space: space, layer: "mchild", segments: ["vertices"] }),
    expected: closureList({ space: makeSpace({ trees: assemble(source) }), layer: "mchild", segments: ["vertices"] }),
  });
  const afterRecompute = space.staleMemoKeys();
  isTrue({
    name: "invalidation: a recomputed entry re-stamps - it is valid again",
    ok: !afterRecompute.includes(flatAddressKey({ layer: asLayerName("mchild"), path: asLayerPath(["vertices"]) })),
    detail: "stale: " + JSON.stringify(afterRecompute),
  });
  touchOf({ space: space, layer: "mbase", segments: ["places2"] });
  const exactStale = space.staleMemoKeys();
  isTrue({
    name: "invalidation: a write on places2 invalidates the places2 readers only",
    ok:
      exactStale.includes(flatAddressKey({ layer: asLayerName("mbase"), path: asLayerPath(["places2"]) })) &&
      !exactStale.includes(flatAddressKey({ layer: asLayerName("mchild"), path: asLayerPath(["vertices"]) })),
    detail: "stale: " + JSON.stringify(exactStale),
  });
}
{
  // The root write protocol: a write at the layer root (an empty
  // path) is the whole layer - every memoized entry that depends on
  // the layer dies, the entries of the other layers survive. The
  // empty-path branch of the covering test, measured (review of
  // PR #96).
  const source = [
    "layer rbase",
    "  shared",
    "    size = 1",
    "layer rother",
    "  own",
    "    size = 2",
    "layer reuser refines @rbase",
    "  taken refines @rbase/shared",
    "    size = 3",
  ].join("\n");
  const space = makeSpace({ trees: assemble(source) });
  equal({
    name: "invalidation: the root write protocol - the reads before any event",
    actual: [readPlain({ space: space, layer: "reuser", segments: ["taken"], key: "size" }).value, readPlain({ space: space, layer: "rother", segments: ["own"], key: "size" }).value],
    expected: [3, 2],
  });
  touchOf({ space: space, layer: "rbase", segments: [] });
  const rootStale = space.staleMemoKeys();
  isTrue({
    name: "invalidation: a root write invalidates every dependent entry of the layer",
    ok: rootStale.includes(flatAddressKey({ layer: asLayerName("reuser"), path: asLayerPath(["taken"]) })),
    detail: "stale: " + JSON.stringify(rootStale),
  });
  isTrue({
    name: "invalidation: a root write leaves the other layers alive",
    ok: rootStale.every((key) => key !== flatAddressKey({ layer: asLayerName("rother"), path: asLayerPath(["own"]) })),
    detail: "stale: " + JSON.stringify(rootStale),
  });
  // Non-vacuous: the surviving entry dies exactly at the write of
  // its OWN layer's root - it was memoized all along.
  touchOf({ space: space, layer: "rother", segments: [] });
  const ownStale = space.staleMemoKeys();
  isTrue({
    name: "invalidation: the survivor dies at its own layer's root write, not before",
    ok: ownStale.includes(flatAddressKey({ layer: asLayerName("rother"), path: asLayerPath(["own"]) })),
    detail: "stale: " + JSON.stringify(ownStale),
  });
}

{
  // Immutability (O16): on a space nobody touches, the results are
  // independent of call order - two fresh spaces walked in opposite
  // orders produce the same dump.
  const source = [
    "layer mbase",
    "  places",
    "    spec",
    "      vtype",
    "        color = \"red\"",
    "    size = 1",
    "",
    "layer mchild refines @mbase",
    "  vertices refines @mchild/places/spec/vtype",
    "    name = \"v\"",
  ].join("\n");
  const dumpOf = (space: Space): unknown => {
    const dump: unknown[] = [];
    for (const [layer, segments] of [
      ["mchild", []],
      ["mchild", ["vertices"]],
      ["mchild", ["places"]],
      ["mbase", []],
      ["mbase", ["places"]],
      ["mbase", ["places", "spec"]],
    ] as Array<[string, string[]]>) {
      dump.push(closureList({ space: space, layer: layer, segments: segments }));
      dump.push(keyList({ space: space, layer: layer, segments: segments }));
      dump.push(anchorList({ space: space, layer: layer, segments: segments }));
      dump.push(readPlain({ space: space, layer: layer, segments: segments, key: "color" }));
      dump.push(readPlain({ space: space, layer: layer, segments: segments, key: "name" }));
      dump.push(readPlain({ space: space, layer: layer, segments: segments, key: "size" }));
    }
    return dump;
  };
  const forward = makeSpace({ trees: assemble(source) });
  const backward = makeSpace({ trees: assemble(source) });
  equal({
    name: "immutability: the dump never depends on call order (O16)",
    actual: dumpOf(forward),
    expected: dumpOf(backward),
  });
}

// ---- the corpus pass ------------------------------------------------------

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

/** Assemble a corpus directory into the layer trees of one space.
 * Same-named layers replace each other, keep-last (the files are
 * walked in sorted order): the replaced names are collected so the
 * caller can pin them - the count is a checked fact, never a number a
 * future corpus edit could shift in silence (review of PR #96). */
const assembleCorpus = (directory: string): { trees: Record<string, RawTree>; replaced: string[] } => {
  const trees: Record<string, RawTree> = {};
  const replaced: string[] = [];
  for (const file of corpusLayerFiles(directory)) {
    const parsed = parseLanguage({ source: fs.readFileSync(file, "utf8") });
    if (parsed.diagnostics.length > 0) {
      throw new Error("corpus diagnostics in " + file + ": " + JSON.stringify(parsed.diagnostics));
    }
    const compiled = compileLanguage({ layers: parsed.layers });
    const expanded = expandCitations({ layerTrees: compiled.layers, declarations: compiled.declarations });
    for (const name of Object.keys(expanded)) {
      if (trees[name] !== undefined && !replaced.includes(name)) replaced.push(name);
      const expandedTree = expanded[name];
      if (expandedTree === undefined) continue;
      trees[name] = expandedTree;
    }
  }
  return { trees, replaced: replaced.sort() };
};

/** Every address of a tree set: the layer roots and every
 * dictionary node under them, special keys included - a path
 * descends dictionary keys only. */
const addressesOf = (trees: Record<string, RawTree>): Address[] => {
  const addresses: Address[] = [];
  for (const name of Object.keys(trees)) {
    const root = trees[name];
    if (root === undefined) continue;
    const walk = ({ node, segments }: { node: RawTree; segments: string[] }): void => {
      addresses.push(brandAddress({ layer: name, segments }));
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
  reads: Array<{ key: string; value: unknown; scan: Array<{ source: [string, string[]]; status: string; raw: unknown }> }>;
  refines: unknown;
}

/** The measured dump of one address: closure, keys, anchors, the
 * reads of every member key plus `refines` with their full status
 * walks, and the refinement entries. */
const dumpAddress = ({ space, address }: { space: Space; address: Address }): DumpEntry => {
  const [layer, path] = address;
  const segments = path.map((segment) => segment as string);
  const keys = space.keys({ layer, path });
  const reads = [...keys, REFINES_KEY].map((key): DumpEntry["reads"][number] => {
    const scan: ReadObservation[] = [];
    const value = space.read({ layer, path, key, scan });
    return {
      key,
      value: plain(value),
      scan: scan.map((observation): DumpEntry["reads"][number]["scan"][number] => ({
        source: [observation.source[0], observation.source[1].map((segment) => segment as string)],
        status: observation.status,
        raw: plain(observation.raw),
      })),
    };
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

/** Record one divergent read, capped so a divergent oracle cannot
 * flood the report. */
const recordReadMismatch = ({ mismatches, layer, segments, key, referencePlain, readValue, referenceScan, readScan }: {
  mismatches: string[]; layer: string; segments: string[]; key: string;
  referencePlain: unknown; readValue: unknown; referenceScan: unknown; readScan: unknown;
}): void => {
  if (mismatches.length >= MISMATCH_REPORT_CAP) return;
  mismatches.push(
    layer + "::" + segments.join("/") + " / " + key +
      " value " + JSON.stringify(referencePlain) + " vs " + JSON.stringify(readValue) +
      " scan " + JSON.stringify(referenceScan) + " vs " + JSON.stringify(readScan),
  );
};

/** Record one divergent address (closure, keys, anchors), capped. */
const recordAddressMismatch = ({ mismatches, layer, segments, closureSame, keysSame, anchorsSame, referenceClosure, mineClosure, referenceKeys, mineKeys, referenceAnchors, mineAnchors }: {
  mismatches: string[]; layer: string; segments: string[]; closureSame: boolean; keysSame: boolean; anchorsSame: boolean;
  referenceClosure: unknown; mineClosure: unknown; referenceKeys: unknown; mineKeys: unknown; referenceAnchors: unknown; mineAnchors: unknown;
}): void => {
  if (mismatches.length >= MISMATCH_REPORT_CAP) return;
  mismatches.push(
    layer + "::" + segments.join("/") +
      (closureSame ? "" : " closure " + JSON.stringify(referenceClosure) + " vs " + JSON.stringify(mineClosure)) +
      (keysSame ? "" : " keys " + JSON.stringify(referenceKeys) + " vs " + JSON.stringify(mineKeys)) +
      (anchorsSame ? "" : " anchors " + JSON.stringify(referenceAnchors) + " vs " + JSON.stringify(mineAnchors)),
  );
};

const corpusDirectory = process.argv[2] ?? "formalisms";
let corpusSkipped = false;

if (!fs.existsSync(corpusDirectory)) {
  corpusSkipped = true;
  console.log("corpus: SKIPPED - no corpus directory at " + corpusDirectory);
  console.log("  (the corpus of item 10 is merged: a skipped corpus pass is a regression)");
} else {
  const { trees, replaced } = assembleCorpus(corpusDirectory);
  const files = corpusLayerFiles(corpusDirectory).length;
  equal({
    name: "corpus: the same-name replacements are the declared shadowings, keep-last",
    actual: replaced,
    expected: ["collection", "graph", "record"],
  });
  const space = makeSpace({ trees: trees });
  const addresses = addressesOf(trees);
  const dump = addresses.map((address) => dumpAddress({ space: space, address: address }));
  const reads = dump.reduce((total, entry) => total + entry.reads.length, 0);

  // The worked example of the specification (section 12): the
  // diamond. The weight of e2 arrives by the second way - the unit
  // default of unit-weighted-hypergraph, carried by the re-rooting,
  // not by the crossed record of bipartite-digraph.
  if (trees["wb1"] !== undefined && trees["unit-weighted-hypergraph"] !== undefined) {
    const diamond = readPlain({ space: space, layer: "wb1", segments: ["arcsAB", "e2"], key: "weight" });
    equal({ name: "corpus: the diamond reads the inherited weight (section 12)", actual: diamond.value, expected: 1 });
    equal({
      name: "corpus: the diamond's provider is the unit default, reached by the second way",
      actual: diamond.statuses,
      expected: ["absent", "absent", "absent", "absent", "absent", "absent", "provides"],
    });
    const closure = closureList({ space: space, layer: "wb1", segments: ["arcsAB", "e2"] });
    const crossed = closure.findIndex((source) => source[0] === "bipartite-digraph" && source[1].join("/") === "specification/arcAB_type");
    const unit = closure.findIndex((source) => source[0] === "unit-weighted-hypergraph" && source[1].join("/") === "edge_type");
    isTrue({
      name: "corpus: the crossed record of the first way arrives at the head of the chain (O2)",
      ok: crossed === 1 && unit > crossed,
      detail: "crossed at " + crossed + ", unit default at " + unit,
    });
  }

  // Immutability at corpus scale: a fresh space, the same addresses
  // in reverse order, the identical dump.
  const reversed = makeSpace({ trees: assembleCorpus(corpusDirectory).trees });
  const reversedDump = [...addresses].reverse().map((address) => dumpAddress({ space: reversed, address: address }));
  equal({
    name: "corpus: the dump of the reverse-order walk is the dump of the forward walk (O16)",
    actual: reversedDump,
    expected: [...dump].reverse(),
  });

  // The oracle pass: the original repository's domain, fed the same
  // assembled trees, compared address by address (C1 to C4).
  const oracleDirectory = process.argv[3];
  if (oracleDirectory === undefined || !fs.existsSync(path.join(oracleDirectory, "space.ts"))) {
    console.log("oracle: SKIPPED - no oracle directory given");
    console.log("  (the conformance pass C1-C4 runs where the original repository is available; the PR states it)");
  } else {
    // The reference kernel's surface, structurally: only what the
    // comparison touches.
    interface OracleAddressModule {
      AddressView: new (layer: string, path: string[]) => unknown;
      PathReference: new (anchor: string, path: string[], major?: number | null) => unknown;
      LayerReference: new (layer: string, major?: number | null) => unknown;
    }
    interface OracleScanObservation {
      source: [string, string[]];
      status: string;
      raw?: unknown;
    }
    interface OracleSpace {
      closure(arg: { layer: string; path: string[] }): Array<[string, string[]]>;
      read(arg: { layer: string; path: string[]; key: string; scan?: OracleScanObservation[] }): unknown;
      keys(arg: { layer: string; path: string[] }): string[];
      anchorsAt(arg: { layer: string; path: string[] }): string[];
      refinesAt(arg: { address: [string, string[]] }): unknown[];
    }
    interface OracleSpaceModule {
      Space: new (layers: Record<string, unknown>) => OracleSpace;
    }
    // The dynamic import of the oracle modules is untyped at the
    // boundary; the double cast is justified: the oracle files are the
    // pinned reference kernel, compiled by the same tsc run, and the
    // interfaces above are its exact exported shape.
    const oracleAddressesModule = (await import(
      pathToFileURL(path.join(oracleDirectory, "addresses.ts")).href
    )) as unknown as OracleAddressModule;
    const oracleSpaceModule = (await import(
      pathToFileURL(path.join(oracleDirectory, "space.ts")).href
    )) as unknown as OracleSpaceModule;

    // The same data under the reference classes: the reference
    // kernel recognizes its own references (instanceof), so the
    // trees are rebuilt value by value.
    const toOracleValue = (value: RawValue): unknown => {
      if (value instanceof PathReference) {
        return value.major === null
          ? new oracleAddressesModule.PathReference(value.anchor, value.path)
          : new oracleAddressesModule.PathReference(value.anchor, value.path, value.major);
      }
      if (value instanceof LayerReference) {
        return value.major === null
          ? new oracleAddressesModule.LayerReference(value.layer)
          : new oracleAddressesModule.LayerReference(value.layer, value.major);
      }
      if (isDictionary(value)) {
        const out: Record<string, unknown> = {};
        for (const key of Object.keys(value)) out[key] = toOracleValue(value[key] ?? null);
        return out;
      }
      if (Array.isArray(value)) return value.map((item) => toOracleValue(item));
      return value;
    };
    const oracleTrees: Record<string, unknown> = {};
    for (const name of Object.keys(trees)) {
      const tree = trees[name];
      if (tree === undefined) continue;
      oracleTrees[name] = toOracleValue(tree);
    }
    const oracleSpace = new oracleSpaceModule.Space(oracleTrees);

    /** Normalize a value of the REFERENCE kernel to plain data -
     * its own instance classes become the same plain shapes as
     * `plain` produces. */
    const plainOracle = (value: unknown): unknown => {
      if (value instanceof oracleAddressesModule.AddressView) {
        const view = value as { layer: string; path: string[] };
        return { view: [view.layer, view.path] };
      }
      if (value instanceof oracleAddressesModule.PathReference) {
        const reference = value as { anchor: string; path: string[]; major: number | null };
        return { reference: [reference.anchor, reference.path, reference.major] };
      }
      if (value instanceof oracleAddressesModule.LayerReference) {
        const layerReference = value as { layer: string; major: number | null };
        return { layerReference: [layerReference.layer, layerReference.major] };
      }
      if (isDictionary(value)) {
        const out: Record<string, unknown> = {};
        for (const key of Object.keys(value)) out[key] = plainOracle(value[key]);
        return out;
      }
      if (Array.isArray(value)) return value.map((item) => plainOracle(item));
      return value;
    };
    const oracleStatus = (status: string): string => (status === "fournit" ? "provides" : status);

    /** One read compared against the oracle: records the mismatch
     * when value or scan differ, and returns whether both matched. */
    const compareRead = ({ mismatches, oracleSpace, layer, segments, read }: {
      mismatches: string[];
      oracleSpace: OracleSpace;
      layer: string;
      segments: string[];
      read: DumpEntry["reads"][number];
    }): boolean => {
      const scan: OracleScanObservation[] = [];
      const referenceValue = oracleSpace.read({ layer, path: segments, key: read.key, scan });
      const referenceScan = scan.map((observation) => ({
        source: observation.source,
        status: oracleStatus(observation.status),
        raw: observation.raw === undefined ? null : plainOracle(observation.raw),
      }));
      const referencePlain = plainOracle(referenceValue);
      const valueSame = JSON.stringify(referencePlain) === JSON.stringify(read.value);
      const scanSame = JSON.stringify(referenceScan) === JSON.stringify(read.scan);
      if (!valueSame || !scanSame) {
        recordReadMismatch({ mismatches, layer, segments, key: read.key, referencePlain, readValue: read.value, referenceScan, readScan: read.scan });
      }
      return valueSame && scanSame;
    };

    let comparedClosures = 0;
    let comparedKeys = 0;
    let comparedAnchors = 0;
    let comparedReads = 0;
    const mismatches: string[] = [];
    for (let index = 0; index < addresses.length; index++) {
      const address = addresses[index];
      if (address === undefined) continue;
      const [layer, path] = address;
      const segments = path.map((segment) => segment as string);
      const mine = dump[index];
      if (mine === undefined) continue;
      const referenceClosure = oracleSpace.closure({ layer, path: segments });
      const closureSame = JSON.stringify(referenceClosure) === JSON.stringify(mine.closure);
      comparedClosures++;
      const referenceKeys = oracleSpace.keys({ layer, path: segments });
      const keysSame = JSON.stringify(referenceKeys) === JSON.stringify(mine.keys);
      comparedKeys++;
      const referenceAnchors = oracleSpace.anchorsAt({ layer, path: segments });
      const anchorsSame = JSON.stringify(referenceAnchors) === JSON.stringify(mine.anchors);
      comparedAnchors++;
      let readsSame = true;
      for (const read of mine.reads) {
        readsSame = compareRead({ mismatches, oracleSpace, layer, segments, read }) && readsSame;
        comparedReads++;
      }
      if (!closureSame || !keysSame || !anchorsSame || !readsSame) {
        recordAddressMismatch({ mismatches, layer, segments, closureSame, keysSame, anchorsSame, referenceClosure, mineClosure: mine.closure, referenceKeys, mineKeys: mine.keys, referenceAnchors, mineAnchors: mine.anchors });
      }
    }
    equal({
      name: "oracle: closures, keys, anchors and reads identical over the whole corpus (C1 to C4)",
      actual: mismatches.slice(0, MISMATCH_REPORT_CAP),
      expected: [],
    });
    console.log(
      "oracle: " + comparedClosures + " closures, " + comparedKeys + " keys, " +
        comparedAnchors + " anchors, " + comparedReads + " reads compared, " +
        (mismatches.length === 0 ? "0" : String(mismatches.length)) + " mismatches",
    );
  }

  console.log(
    "corpus: " + files + " layer files parsed and assembled into " +
      Object.keys(trees).length + " layers, " + addresses.length + " addresses measured, " +
      reads + " reads measured",
  );
}

// ---- the report -----------------------------------------------------------

if (failures.length > 0) {
  console.log("failures:");
  for (const failure of failures) console.log("  - " + failure.replace("\n  ", "\n    "));
}
console.log("passed: " + passed + ", failed: " + failed);
if (failed > 0 || corpusSkipped) process.exitCode = 1;