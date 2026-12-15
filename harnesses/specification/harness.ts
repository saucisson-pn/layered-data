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
import { compileLanguage, type Declaration } from "../../src/domain/language/compiler.ts";
import { expandCitations } from "../../src/domain/language/citations.ts";
import { makeSpace, type Space, type ReadObservation } from "../../src/domain/space.ts";
import {
  layerOrder,
  desugarLayer,
  desugarSpace,
} from "../../src/domain/desugaring.ts";
import {
  runChecks,
  runChecksFirstOrder,
  registryContractsOf,
  registryAuditOf,
  vacantChecksOf,
  walkFlattened,
  carriedLabelsOf,
} from "../../src/domain/checks.ts";
import {
  tryParseFormula,
  canonicalFormula,
  evaluateFormula,
  renderJudgmentMessage,
} from "../../src/domain/formulas.ts";
import {
  validateSpace,
  readMatchesExpectation,
  formatExpectation,
} from "../../src/domain/validation.ts";
import {
  asDisplayFunction,
  asDisplayGuard,
  asGlyph,
  displayTemplateOf,
  drawingEntriesOf,
  drawnGlyphsOf,
  dressingCountOf,
  glyphListOf,
  guardHolds,
  type DrawingEntry,
  type DrawnGlyphs,
  type Glyph,
  type DisplayGuard,
} from "../../src/domain/display.ts";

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
  checks: {
    runChecks: typeof runChecks;
    runChecksFirstOrder: typeof runChecksFirstOrder;
    registryContractsOf: typeof registryContractsOf;
    registryAuditOf: typeof registryAuditOf;
    vacantChecksOf: typeof vacantChecksOf;
  };
  formulas: {
    tryParseFormula: typeof tryParseFormula;
    canonicalFormula: typeof canonicalFormula;
    evaluateFormula: typeof evaluateFormula;
    renderJudgmentMessage: typeof renderJudgmentMessage;
  };
  validation: {
    validateSpace: typeof validateSpace;
    readMatchesExpectation: typeof readMatchesExpectation;
    formatExpectation: typeof formatExpectation;
  };
  display: {
    asDisplayFunction: typeof asDisplayFunction;
    asGlyph: typeof asGlyph;
    asDisplayGuard: typeof asDisplayGuard;
    glyphListOf: typeof glyphListOf;
    displayTemplateOf: typeof displayTemplateOf;
    drawingEntriesOf: typeof drawingEntriesOf;
    guardHolds: typeof guardHolds;
    drawnGlyphsOf: typeof drawnGlyphsOf;
    dressingCountOf: typeof dressingCountOf;
  };
}

const realDomain: Domain = {
  makeSpace,
  desugaring: { layerOrder, desugarLayer, desugarSpace },
  checks: { runChecks, runChecksFirstOrder, registryContractsOf, registryAuditOf, vacantChecksOf },
  formulas: { tryParseFormula, canonicalFormula, evaluateFormula, renderJudgmentMessage },
  validation: { validateSpace, readMatchesExpectation, formatExpectation },
  display: {
    asDisplayFunction,
    asGlyph,
    asDisplayGuard,
    glyphListOf,
    displayTemplateOf,
    drawingEntriesOf,
    guardHolds,
    drawnGlyphsOf,
    dressingCountOf,
  },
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


/** One registry contract record, hand-built: the level and the
 * required slot levels. The fixture registries of the obligations
 * below write the same shape the kernel reads. */
const registryContractOf = ({
  level,
  required = {},
}: {
  level: string;
  required?: Record<string, string>;
}): RawTree => ({
  level,
  required: { ...required },
});

/** The registry layer, built by hand: the nine contracts of the
 * check registry, exactly the shape the kernel reads. The fixture
 * spaces that pose labels without the corpus carry it. Simple's
 * conditional group is the full one: the `ordered` slot resolves
 * the branch - the directed branch reads the typed ends, the plain
 * branch reads the arrows. */
const registryTrees = (): Record<string, RawTree> => ({
  "check-registry": {
    specification: {
      containers: registryContractOf({ level: "root" }),
      cardinality: registryContractOf({ level: "root" }),
      simple: {
        level: "root",
        required: { edges: "root" },
        optional: { ordered: "root" },
        conditional: {
          slot: "ordered",
          operand: "edges",
          "true": { "end-source": "instance", "end-target": "instance" },
          "false": { arrows: "root", "arrow-vertex": "root" },
        },
      },
      nonempty: registryContractOf({ level: "root", required: { edges: "root", arrows: "root", "arrow-vertex": "root" } }),
      sperner: registryContractOf({ level: "root", required: { edges: "root", arrows: "root", "arrow-vertex": "root" } }),
      "k-partite": registryContractOf({ level: "root", required: { vertices: "root", edges: "root", arrows: "root", "arrow-vertex": "root" } }),
      oriented: registryContractOf({ level: "instance", required: { "end-source": "instance", "end-target": "instance" } }),
      dag: registryContractOf({ level: "instance", required: { "end-source": "instance", "end-target": "instance" } }),
      arbre: registryContractOf({ level: "root", required: { vertices: "root", edges: "root" } }),
    },
  },
});

/** The probe world of the strate comparison (C6), written in the
 * language: the registry layer (the nine contracts), the base with
 * the simple and nonempty couples, the ordered base with its typed
 * arcs, the double-carry probe (two sources posing the same label),
 * and the three failing worlds - the set probe (repeated vertex,
 * multiple edge, empty edge), the ordered probe (the loop and the
 * parallel arcs, the 2-cycle legal), the antichain probe. */
const C6_SOURCE = [
  "layer check-registry",
  "  specification",
  "    simple",
  "      level = \"root\"",
  "      required",
  "        edges = \"root\"",
  "      optional",
  "        ordered = \"root\"",
  "      conditional",
  "        slot = \"ordered\"",
  "        operand = \"edges\"",
  "        true",
  "          end-source = \"instance\"",
  "          end-target = \"instance\"",
  "        false",
  "          arrows = \"root\"",
  "          arrow-vertex = \"root\"",
  "    nonempty",
  "      level = \"root\"",
  "      required",
  "        edges = \"root\"",
  "        arrows = \"root\"",
  "        arrow-vertex = \"root\"",
  "    sperner",
  "      level = \"root\"",
  "      required",
  "        edges = \"root\"",
  "        arrows = \"root\"",
  "        arrow-vertex = \"root\"",
  "",
  "layer c6base",
  "  bind vertices -> \"vertices\"",
  "  bind edges -> \"edges\"",
  "  bind arrows -> \"arrows\"",
  "  bind arrow-vertex -> \"vertex\"",
  "  bind ordered -> false",
  "  check simple",
  "    level = \"root\"",
  "    condition = \"ordered\"",
  "    judgment",
  "      when = \"false\"",
  "      formula = \"forall e in edges: forall a1, a2 in e/arrows: (not a1/vertex) or (not a2/vertex) or (a1 = a2) or (a1/vertex != a2/vertex)\"",
  "      message = \"simple: repeated vertex ({e} : {a1/vertex*})\"",
  "    judgment",
  "      when = \"false\"",
  "      formula = \"forall e1, e2 in edges: (e1 = e2) or (not (exists a in e1/arrows: a = a)) or (not (exists a in e2/arrows: a = a)) or (not ((forall v in vertices: ((exists a1 in e1/arrows: a1/vertex = v) => (exists a2 in e2/arrows: a2/vertex = v))) and (forall v in vertices: ((exists a1 in e2/arrows: a1/vertex = v) => (exists a2 in e1/arrows: a2/vertex = v)))))\"",
  "      message = \"simple: multiple edge ({e1} == {e2})\"",
  "    judgment",
  "      when = \"true\"",
  "      formula = \"forall e in edges: ((e/source) and (e/target)) => (not (e/source = e/target))\"",
  "      message = \"simple: loop ({e} : {e/source*})\"",
  "    judgment",
  "      when = \"true\"",
  "      formula = \"forall e1, e2 in edges: (e1 = e2) or (not e1/source) or (not e1/target) or (not e2/source) or (not e2/target) or (not ((e1/source = e2/source) and (e1/target = e2/target)))\"",
  "      message = \"simple: multiple edge ({e1} == {e2} : ({e1/source*}, {e2/target*}))\"",
  "  check nonempty",
  "    level = \"root\"",
  "    judgment",
  "      formula = \"forall e in edges: exists a in e/arrows: a/vertex\"",
  "      message = \"nonempty: empty edge ({e})\"",
  "",
  "layer c6spernerdef refines @c6base",
  "  check sperner",
  "    level = \"root\"",
  "    judgment",
  "      formula = \"forall e1, e2 in edges: (e1 = e2) or (exists v in vertices: (exists a in e2/arrows: a/vertex = v) and (not (exists a in e1/arrows: a/vertex = v)))\"",
  "      message = \"sperner: edge {e2} contained in {e1}\"",
  "",
  "layer c6obase refines @c6base",
  "  bind ordered -> true",
  "  edge_type",
  "    bind end-source -> \"source\"",
  "    bind end-target -> \"target\"",
  "    arrows",
  "      source",
  "        vertex = @edge_type/source",
  "      target",
  "        vertex = @edge_type/target",
  "",
  "layer c6set refines @c6base",
  "  vertices",
  "    v1",
  "    v2",
  "    v3",
  "  edges",
  "    e1",
  "      arrows",
  "        a1",
  "          vertex = @c6set/vertices/v1",
  "        a2",
  "          vertex = @c6set/vertices/v1",
  "    e2",
  "      arrows",
  "        b1",
  "          vertex = @c6set/vertices/v2",
  "        b2",
  "          vertex = @c6set/vertices/v3",
  "    e3",
  "      arrows",
  "        c1",
  "          vertex = @c6set/vertices/v3",
  "        c2",
  "          vertex = @c6set/vertices/v2",
  "    e4",
  "      arrows",
  "",
  "layer c6ord refines @c6obase",
  "  check simple",
  "  vertices",
  "    v1",
  "    v2",
  "    v3",
  "  edges",
  "    l1 refines @c6obase/edge_type",
  "      source = @c6ord/vertices/v1",
  "      target = @c6ord/vertices/v1",
  "    p1 refines @c6obase/edge_type",
  "      source = @c6ord/vertices/v1",
  "      target = @c6ord/vertices/v2",
  "    p2 refines @c6obase/edge_type",
  "      source = @c6ord/vertices/v1",
  "      target = @c6ord/vertices/v2",
  "    q1 refines @c6obase/edge_type",
  "      source = @c6ord/vertices/v1",
  "      target = @c6ord/vertices/v3",
  "    q2 refines @c6obase/edge_type",
  "      source = @c6ord/vertices/v3",
  "      target = @c6ord/vertices/v1",
  "",
  "layer c6antichain refines @c6spernerdef",
  "  vertices",
  "    v1",
  "    v2",
  "    v3",
  "  edges",
  "    e1",
  "      arrows",
  "        a1",
  "          vertex = @c6antichain/vertices/v1",
  "        a2",
  "          vertex = @c6antichain/vertices/v2",
  "        a3",
  "          vertex = @c6antichain/vertices/v3",
  "    e2",
  "      arrows",
  "        b1",
  "          vertex = @c6antichain/vertices/v1",
  "        b2",
  "          vertex = @c6antichain/vertices/v2",
  "",
  "layer c6spernerdef2 refines @c6base",
  "  check sperner",
  "    level = \"root\"",
  "    judgment",
  "      formula = \"forall e1, e2 in edges: (e1 = e2) or (exists v in vertices: (exists a in e2/arrows: a/vertex = v) and (not (exists a in e1/arrows: a/vertex = v)))\"",
  "      message = \"sperner: edge {e2} contained in {e1}\"",
  "",
  "layer c6twice refines @c6spernerdef then @c6spernerdef2",
  "  vertices",
  "    v1",
  "    v2",
  "    v3",
  "  edges",
  "    e1",
  "      arrows",
  "        a1",
  "          vertex = @c6twice/vertices/v1",
  "        a2",
  "          vertex = @c6twice/vertices/v2",
  "        a3",
  "          vertex = @c6twice/vertices/v3",
  "    e2",
  "      arrows",
  "        b1",
  "          vertex = @c6twice/vertices/v1",
  "        b2",
  "          vertex = @c6twice/vertices/v2"
].join("\n");

/** The cause of one check error or FO judgment, normalized for the
 * strate comparison: the cause word and its witnesses, the
 * symmetric pairs folded, the containment directed. */
const causeOf = (message: string): string => {
  let match = /^simple: repeated vertex \((\S+) : (\S+)\)$/.exec(message);
  if (match !== null) return "repeated " + (match[1] ?? "") + " " + (match[2] ?? "");
  match = /^simple: multiple edge \((\S+) == (\S+)( : .*)?\)$/.exec(message);
  if (match !== null) return "multiple " + [match[1] ?? "", match[2] ?? ""].sort().join("|");
  match = /^simple: loop \((\S+) : (\S+)\)$/.exec(message);
  if (match !== null) return "loop " + (match[1] ?? "") + " " + (match[2] ?? "");
  match = /^nonempty: empty edge \((\S+)\)$/.exec(message);
  if (match !== null) return "empty " + (match[1] ?? "");
  match = /^sperner: (\S+) contains (\S+)$/.exec(message);
  if (match !== null) return "contains " + (match[1] ?? "") + ">" + (match[2] ?? "");
  match = /^sperner: edge (\S+) contained in (\S+)$/.exec(message);
  if (match !== null) return "contains " + (match[2] ?? "") + ">" + (match[1] ?? "");
  return "unparsed: " + message;
};

/** The answers of one dz fixture space: the closures, the keys and
 * the reads of every walked address, layer by layer. The desugaring
 * comparison (C5) needs the reading answers of a FRESH space - a
 * polluted memo would under-copy (the closures memoize before the
 * rewrite). */
const dzAnswersOf = (space: Space): string => {
  const parts: string[] = [];
  for (const layer of ["dz-a", "dz-z", "dz-b"]) {
    const name = asLayerName(layer);
    for (const address of walkFlattened({ space, layer: name })) {
      parts.push(
        address[0] +
          "::" +
          address[1].map((segment) => segment as string).join("/") +
          " closure=" +
          JSON.stringify(
            space.closure({ layer: address[0], path: address[1] }).map((source) => [
              source[0],
              source[1].map((segment) => segment as string),
            ]),
          ) +
          " keys=" +
          JSON.stringify(space.keys({ layer: address[0], path: address[1] })),
      );
      for (const key of space.keys({ layer: address[0], path: address[1] })) {
        parts.push(
          "  read " + key + "=" + JSON.stringify(plain(space.read({ layer: address[0], path: address[1], key }))),
        );
      }
    }
  }
  return parts.join("\n");
};

// ---- the display probe world (item 16) ------------------------------------

/** The dv world: a scheme (thing_type, special_type refining it), a
 * generic lens (the unguarded circle), the guard family (comparison,
 * member, presence, multi-segment path - each on a lens child of the
 * generic), the template family (partial override, glyphs block,
 * empty block, unknown shape), the specificity family (a special
 * entry, a generic-first ordering, an incomparable tie), and three
 * models whose members carry the data the guards read (a number, a
 * zero, an absent key, a numeric string, a sub-address, a scalar
 * intermediate, a bare node). Every pin below is measured, never
 * guessed - the world was probed before it was frozen. */
const DV_SOURCE = [
  "layer dv-scheme",
  "  specification",
  "    thing_type",
  "      abstract mark",
  "    special_type refines @dv-scheme/specification/thing_type",
  "",
  "layer dv-generic refines @dv-scheme",
  "  extend specification",
  "    extend thing_type",
  "      display",
  '        shape = "circle"',
  '        fill = "#ffffff"',
  "",
  "layer dv-lens refines @dv-generic then @dv-scheme",
  "  extend specification",
  "    extend thing_type",
  "      extend display",
  '        override fill = "#ff0000"',
  "",
  "layer dv-multi refines @dv-generic then @dv-scheme",
  "  extend specification",
  "    extend thing_type",
  "      extend display",
  "        glyphs",
  "          g1",
  '            shape = "circle"',
  '            fill = "#00ff00"',
  "          g2",
  '            shape = "box"',
  '            stroke = "#000000"',
  "",
  "layer dv-guarded refines @dv-generic then @dv-scheme",
  "  extend specification",
  "    extend thing_type",
  "      extend display when (mark >= 0)",
  '        override shape = "ellipse"',
  '        override fill = "#00ffff"',
  "",
  "layer dv-child refines @dv-guarded",
  "  extend specification",
  "    extend thing_type",
  "      extend display when (mark > 0)",
  '        override shape = "box"',
  '        override fill = "#ff00ff"',
  "",
  "layer dv-member refines @dv-generic then @dv-scheme",
  "  extend specification",
  "    extend thing_type",
  "      extend display when mark in [1, 3]",
  '        override shape = "rectangle"',
  '        override fill = "#ffff00"',
  "",
  "layer dv-present refines @dv-generic then @dv-scheme",
  "  extend specification",
  "    extend thing_type",
  "      extend display when mark",
  '        override shape = "ellipse"',
  '        override fill = "#654321"',
  "",
  "layer dv-deep refines @dv-generic then @dv-scheme",
  "  extend specification",
  "    extend thing_type",
  "      extend display when sub/deep",
  '        override shape = "ellipse"',
  '        override fill = "#123456"',
  "",
  "layer dv-unknown refines @dv-generic then @dv-scheme",
  "  extend specification",
  "    extend thing_type",
  "      extend display",
  '        override shape = "hexagon"',
  "",
  "layer dv-empty refines @dv-generic then @dv-scheme",
  "  extend specification",
  "    extend thing_type",
  "      extend display",
  "        glyphs",
  "",
  "layer dv-specific refines @dv-generic then @dv-scheme",
  "  extend specification",
  "    extend special_type",
  "      display",
  '        shape = "box"',
  '        fill = "#ffaa00"',
  "",
  "// the same entries in the other key order: the generic thing_type",
  "// is redeclared first, so its entry walks before the special one",
  "layer dv-order refines @dv-generic then @dv-scheme",
  "  extend specification",
  "    extend thing_type",
  "    extend special_type",
  "      display",
  '        shape = "box"',
  '        fill = "#ffaa00"',
  "",
  "layer dv-par",
  "  specification",
  "    other_type",
  "",
  "layer dv-tie refines @dv-generic then @dv-scheme then @dv-par",
  "  extend specification",
  "    extend other_type",
  "      display",
  '        shape = "line"',
  '        arrow = "plain"',
  "",
  "layer dv-tie-perm refines @dv-generic then @dv-scheme then @dv-par",
  "  extend specification",
  "    extend thing_type",
  "    extend other_type",
  "      display",
  '        shape = "line"',
  '        arrow = "plain"',
  "",
  "layer dv-model refines @dv-scheme",
  "  things",
  "    t1 refines @dv-scheme/specification/thing_type",
  "      mark = 2",
  "    t2 refines @dv-scheme/specification/thing_type",
  "      mark = 0",
  "    t3 refines @dv-scheme/specification/thing_type",
  "    t4 refines @dv-scheme/specification/thing_type",
  "      mark = 3",
  "    u2 refines @dv-scheme/specification/thing_type",
  '      mark = "3"',
  "    w1 refines @dv-scheme/specification/thing_type",
  "      sub",
  "        deep = 1",
  "    w2 refines @dv-scheme/specification/thing_type",
  "      sub = 5",
  "    w3 refines @dv-scheme/specification/thing_type",
  "",
  "layer dv-model-s refines @dv-scheme",
  "  things",
  "    s1 refines @dv-scheme/specification/special_type",
  "",
  "layer dv-model-t refines @dv-scheme then @dv-par",
  "  things",
  "    u1 refines @dv-scheme/specification/thing_type then @dv-par/specification/other_type",
  "      mark = 1",
].join("\n");

/** One drawn node of the real domain, normalized to plain data (the
 * corpus passes drive the real functions directly). */
const drawnPlain = (drawn: DrawnGlyphs | null): unknown =>
  drawn === null
    ? null
    : {
        glyphs: drawn.glyphs,
        guarded: drawn.guarded,
        hit: drawn.hit.map((type) => [type[0], type[1].map((segment) => segment as string)]),
      };

/** One drawing entry normalized to plain data: the branded addresses
 * become plain arrays, the glyphs and the guard are data already. */
interface EntrySnapshot {
  path: string[];
  glyphs: Glyph[];
  guard: DisplayGuard | null;
  types: Array<[string, string[]]>;
}

/** One drawn node normalized to plain data. */
interface DrawnSnapshot {
  glyphs: Glyph[];
  guarded: boolean;
  hit: Array<[string, string[]]>;
}

const entryPlain = (entry: DrawingEntry): EntrySnapshot => ({
  path: entry.path.map((segment) => segment as string),
  glyphs: entry.glyphs,
  guard: entry.guard,
  types: entry.types.map((type) => [type[0], type[1].map((segment) => segment as string)]),
});

/** The entries of one lens under the domain under test. */
const entriesOf = ({ domain, space, lens }: { domain: Domain; space: Space; lens: string }): EntrySnapshot[] =>
  domain.display.drawingEntriesOf({ space, lens: asLayerName(lens) }).map(entryPlain);

/** The entry summary a pin reads: path, glyph shapes, guard kind. */
const entrySummary = (entries: readonly EntrySnapshot[]): unknown =>
  entries.map((entry) => [
    entry.path.join("/"),
    entry.glyphs.map((glyph) => glyph.shape),
    entry.guard === null ? null : entry.guard.kind,
  ]);

/** One drawn node under the domain under test, normalized. */
const drawnOf = ({
  domain,
  space,
  lens,
  layer,
  segments,
}: {
  domain: Domain;
  space: Space;
  lens: string;
  layer: string;
  segments: readonly string[];
}): DrawnSnapshot | null => {
  const drawn = domain.display.drawnGlyphsOf({
    space,
    lens: asLayerName(lens),
    layer: asLayerName(layer),
    path: asLayerPath(segments),
  });
  return drawn === null
    ? null
    : {
        glyphs: drawn.glyphs,
        guarded: drawn.guarded,
        hit: drawn.hit.map((type) => [type[0], type[1].map((segment) => segment as string)]),
      };
};

/** The display template of one lens path under the domain under test. */
const templateOf = ({
  domain,
  space,
  lens,
  segments,
}: {
  domain: Domain;
  space: Space;
  lens: string;
  segments: readonly string[];
}): Glyph[] | null =>
  domain.display.displayTemplateOf({ space, lens: asLayerName(lens), path: asLayerPath(segments) });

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
      const space = domain.makeSpace({ trees: trees });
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
      const space = domain.makeSpace({ trees: trees });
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
      const diamond = domain.makeSpace({ trees: assemble([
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
      ].join("\n")) });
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
      const space = domain.makeSpace({ trees: trees });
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
      const double = domain.makeSpace({ trees: assemble([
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
      ].join("\n")) });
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
      const space = domain.makeSpace({ trees: trees });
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
        space = domain.makeSpace({ trees: assemble(source) });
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
      const late = domain.makeSpace({ trees: assemble([
        "layer lroot",
        "  point = @lchild/missing",
        "",
        "layer lchild refines @lroot",
        "  extend missing",
        "    found = 9",
      ].join("\n")) });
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
      const deep = domain.makeSpace({ trees: assemble([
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
      ].join("\n")) });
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
      const space = domain.makeSpace({ trees: trees });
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
      const union = domain.makeSpace({ trees: assemble([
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
      ].join("\n")) });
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
      const space = domain.makeSpace({ trees: trees });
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
      const space = domain.makeSpace({ trees: trees });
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
      const space = domain.makeSpace({ trees: trees });
      kit.equal({
        name: "O11: the members of every source, in closure order",
        actual: keyList({ space: space, layer: "dc", segments: ["places"] }),
        expected: ["size", "color"],
      });
      const slots = domain.makeSpace({ trees: assemble([
        "layer ta",
        "  abstract slot",
        "  value = 1",
        "",
        "layer tb refines @ta",
      ].join("\n")) });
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
      const space = domain.makeSpace({ trees: trees });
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
      domain.desugaring.desugarSpace(domain.makeSpace({ trees: trees }));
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
      const space = domain.makeSpace({ trees: trees });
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
      const wrongSpace = domain.makeSpace({ trees: wrong });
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
      const space = domain.makeSpace({ trees: trees });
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
      const space = domain.makeSpace({ trees: assemble(source) });
      closureList({ space: space, layer: "ca", segments: [] });
      kit.isTrue({
        name: "O16: the guarded cycle left the journal empty",
        ok: space.memoSize() === 0,
        detail: "memo size " + space.memoSize(),
      });
      // The cycle of three chained nodes: the guard fires, the
      // results stay unmemorized.
      const ring = domain.makeSpace({ trees: assemble([
        "layer xa refines @xb",
        "  hub refines @xb/n1",
        "",
        "layer xb refines @xa",
        "  n1 refines @xb/deep",
        "  deep refines @xa/hub",
      ].join("\n")) });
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
      const spaceA = domain.makeSpace({ trees: assemble(source) });
      closureList({ space: spaceA, layer: "ca", segments: [] });
      kit.isTrue({
        name: "O17: a cycle walk memorizes nothing",
        ok: spaceA.memoSize() === 0,
        detail: "memo size " + spaceA.memoSize(),
      });
      // The observed results never depend on call order (C8): two
      // fresh spaces walked in opposite orders answer the same.
      const spaceB = domain.makeSpace({ trees: assemble(source) });
      closureList({ space: spaceB, layer: "cb", segments: [] });
      closureList({ space: spaceB, layer: "ca", segments: [] });
      const spaceC = domain.makeSpace({ trees: assemble(source) });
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
      const space = domain.makeSpace({ trees: assemble(source) });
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
      const warm = domain.makeSpace({ trees: assemble(source) });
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
      const cyclic = domain.makeSpace({ trees: assemble([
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
      ].join("\n")) });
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
      const space = domain.makeSpace({ trees: assemble(source) });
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
      const rooted = domain.makeSpace({ trees: assemble([
        "layer rbase",
        "  shared",
        "    size = 1",
        "layer rother",
        "  own",
        "    size = 2",
        "layer reuser refines @rbase",
        "  taken refines @rbase/shared",
        "    size = 3",
      ].join("\n")) });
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
      const space = domain.makeSpace({ trees: trees });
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
      const chain = domain.makeSpace({ trees: assemble([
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
      ].join("\n")) });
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
      const space = domain.makeSpace({ trees: trees });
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
      const space = domain.makeSpace({ trees: trees });
      kit.equal({
        name: "T3: a null declaration stays enumerated - the abstract slot",
        actual: keyList({ space: space, layer: "tb", segments: [] }),
        expected: ["slot", "value"],
      });
      const chain = domain.makeSpace({ trees: assemble([
        "layer da",
        "  places",
        "    size = 1",
        "",
        "layer db refines @da",
        "  extend places",
        "    color = \"red\"",
      ].join("\n")) });
      const before = keyList({ space: chain, layer: "db", segments: ["places"] });
      const grown = domain.makeSpace({ trees: assemble([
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
      ].join("\n")) });
      const after = keyList({ space: grown, layer: "db", segments: ["places"] });
      kit.isTrue({
        name: "T3: growing the stack never removes keys",
        ok: before.every((key) => after.includes(key)),
        detail: "before " + JSON.stringify(before) + ", after " + JSON.stringify(after),
      });
    },
  },
  {
    id: "O15",
    title: "a label has one semantics per registry; an unknown label never breaks the execution",
    run: ({ kit, domain }) => {
      // Silent: the execution meets an unknown label and withdraws.
      const space = domain.makeSpace({ trees: { oa: { checks: ["bogus"] } } });
      kit.equal({
        name: "O15: an unknown label never errors",
        actual: domain.checks.runChecks({ space, layer: asLayerName("oa") }),
        expected: [],
      });
      kit.equal({
        name: "O15: the execution records the unknown label as a diagnostic, never as an exception",
        actual: space.diagnostics,
        expected: [
          {
            kind: "label-unknown",
            address: ["oa", []],
            fact: { code: "label-unknown", parameters: { tag: "bogus" } },
          },
        ],
      });
      const known = domain.validation.validateSpace({ space, layerNames: [asLayerName("oa")] });
      kit.equal({
        name: "O15: the validation answers for the unknown label",
        actual: known.verdicts,
        expected: [
          { kind: "unknown-label", fact: { code: "unknown-label", parameters: { layer: "oa", tag: "bogus" } } },
        ],
      });
      // One semantics: a couple is never replaced. The divergent
      // re-pose is a verdict naming the genealogy; the alpha-renamed
      // identical re-pose is tolerated.
      const couple = ({ formula, message }: { formula: string; message: string }): RawTree => ({
        level: "root",
        condition: null,
        judgments: [{ when: null, formula, message }],
      });
      const trees: Record<string, RawTree> = {
        "ob-def": { "check-definitions": { dup: couple({ formula: "forall e in edges: e", message: "dup: {e}" }) } },
        "ob-rediv": {
          refines: [new LayerReference({ layer: asLayerName("ob-def") })],
          "check-definitions": { dup: couple({ formula: "forall e in edges: e", message: "OTHER: {e}" }) },
        },
        "ob-same": {
          refines: [new LayerReference({ layer: asLayerName("ob-def") })],
          "check-definitions": { dup: couple({ formula: "forall x in edges: x", message: "dup: {x}" }) },
        },
      };
      const reposed = domain.validation.validateSpace({
        space: domain.makeSpace({ trees: trees }),
        layerNames: [asLayerName("ob-def"), asLayerName("ob-rediv"), asLayerName("ob-same")],
      });
      kit.equal({
        name: "O15: the divergent re-pose is a verdict, the alpha-renamed identical re-pose is tolerated",
        actual: reposed.verdicts,
        expected: [
          {
            kind: "redefined-check",
            fact: {
              code: "redefined-check",
              parameters: { name: "dup", definer: "ob-def::.", reposer: "ob-rediv::." },
            },
          },
        ],
      });
      kit.equal({
        name: "O15: every pose is judged for readability exactly once",
        actual: reposed.statistics.couples,
        expected: 3,
      });
      // The alpha-renaming is measured directly, on the canonical
      // forms: the quantified variables rename, the body does not.
      const canonical = (source: string): string | null => {
        const parsed = domain.formulas.tryParseFormula(source);
        return "formula" in parsed ? domain.formulas.canonicalFormula({ formula: parsed.formula }) : null;
      };
      const first = canonical("forall e in edges: e");
      const second = canonical("forall x in edges: x");
      const other = canonical("forall e in edges: e/e");
      kit.isTrue({
        name: "O15: the canonical identity renames the quantified variables and nothing else",
        ok:
          first !== null &&
          first === second &&
          other !== null &&
          first !== other,
        detail: "first " + String(first) + ", second " + String(second) + ", other " + String(other),
      });
    },
  },
  {
    id: "V1",
    title: "a check carried but unable to judge is the validation's verdict",
    run: ({ kit, domain }) => {
      const trees: Record<string, RawTree> = {
        ...registryTrees(),
        va: { checks: ["simple"] },
        vb: { checks: ["simple"] },
        vc: { refines: [new LayerReference({ layer: asLayerName("vb") })] },
        vd: { checks: ["oriented"] },
        ve: { refines: [new LayerReference({ layer: asLayerName("vd") })] },
      };
      const space = domain.makeSpace({ trees: trees });
      const names = ["va", "vb", "vc", "vd", "ve"].map(asLayerName);
      const inventory = domain.checks.vacantChecksOf({
        space,
        layerNames: names,
        contracts: domain.checks.registryContractsOf({ space }),
      });
      kit.equal({
        name: "V1: the vacancy inventory reads the contract's slots, the conditional group resolved",
        actual: inventory.map((vacancy) => [
          vacancy.address[0],
          vacancy.tag,
          vacancy.slot,
          vacancy.level,
          vacancy.posed,
        ]),
        expected: [
          ["va", "simple", "edges", "root", true],
          ["va", "simple", "arrows", "root", true],
          ["va", "simple", "arrow-vertex", "root", true],
          ["vb", "simple", "edges", "root", true],
          ["vb", "simple", "arrows", "root", true],
          ["vb", "simple", "arrow-vertex", "root", true],
          ["vc", "simple", "edges", "root", false],
          ["vc", "simple", "arrows", "root", false],
          ["vc", "simple", "arrow-vertex", "root", false],
          ["vd", "oriented", "end-source", "instance", true],
          ["vd", "oriented", "end-target", "instance", true],
        ],
      });
      kit.isTrue({
        name: "V1: an inherited instance check never reaches the inventory",
        ok: inventory.every((vacancy) => vacancy.address[0] !== "ve"),
        detail: JSON.stringify(inventory.map((vacancy) => vacancy.address[0])),
      });
      const outcome = domain.validation.validateSpace({ space, layerNames: names });
      const vacant = ({ where, tag, slot }: { where: string; tag: string; slot: string }) => ({
        kind: "check-vacant",
        fact: { code: "vacant-check", parameters: { where, tag, slot } },
      });
      kit.equal({
        name: "V1: the verdicts answer for the posed vacancies and the inherited root ones",
        actual: outcome.verdicts,
        expected: [
          vacant({ where: "va::.", tag: "simple", slot: "edges" }),
          vacant({ where: "va::.", tag: "simple", slot: "arrows" }),
          vacant({ where: "va::.", tag: "simple", slot: "arrow-vertex" }),
          vacant({ where: "vb::.", tag: "simple", slot: "edges" }),
          vacant({ where: "vb::.", tag: "simple", slot: "arrows" }),
          vacant({ where: "vb::.", tag: "simple", slot: "arrow-vertex" }),
          vacant({ where: "vc::.", tag: "simple", slot: "edges" }),
          vacant({ where: "vc::.", tag: "simple", slot: "arrows" }),
          vacant({ where: "vc::.", tag: "simple", slot: "arrow-vertex" }),
          vacant({ where: "vd::.", tag: "oriented", slot: "end-source" }),
          vacant({ where: "vd::.", tag: "oriented", slot: "end-target" }),
        ],
      });
      kit.equal({
        name: "V1: the statistics carry the inventory's count",
        actual: [outcome.statistics.vacant, outcome.statistics.labels],
        expected: [11, 5],
      });
    },
  },
  {
    id: "V2",
    title: "an instance-level slot bound at a root is dead for every descending reading layer",
    run: ({ kit, domain }) => {
      const space = domain.makeSpace({ trees: {
        ...registryTrees(),
        da: { bindings: { "end-source": "src" } },
        db: { refines: [new LayerReference({ layer: asLayerName("da") })], checks: ["oriented"] },
      } });
      const outcome = domain.validation.validateSpace({
        space,
        layerNames: [asLayerName("da"), asLayerName("db")],
      });
      kit.equal({
        name: "V2: the dead binding is a verdict naming the layer, the slot, the tag, the reader",
        actual: outcome.verdicts,
        expected: [
          {
            kind: "check-vacant",
            fact: { code: "vacant-check", parameters: { where: "db::.", tag: "oriented", slot: "end-target" } },
          },
          {
            kind: "dead-binding",
            fact: {
              code: "dead-binding",
              parameters: { layer: "da", slot: "end-source", tag: "oriented", readingLayer: "db" },
            },
          },
        ],
      });
      kit.equal({
        name: "V2: the statistics carry the dead binding",
        actual: [outcome.statistics.deadBindings, outcome.statistics.vacant],
        expected: [1, 1],
      });
    },
  },
  {
    id: "V3",
    title: "an embedded test replays at its layer, never at the layers that inherit it",
    run: ({ kit, domain }) => {
      const space = domain.makeSpace({ trees: {
        ta: {
          tests: {
            "a/one": 1,
            "a/absent": null,
            "a/lref": new LayerReference({ layer: asLayerName("tb") }),
            "a/pref": new PathReference({ anchor: asLayerName("ta"), path: asLayerPath(["b"]) }),
            "a/list": [1, 2],
            "a/betrayed": 5,
            "a/badpref": new PathReference({ anchor: asLayerName("ta"), path: asLayerPath(["b"]) }),
            "a/two": null,
          },
          a: {
            one: 1,
            two: 2,
            lref: new LayerReference({ layer: asLayerName("tb") }),
            list: [1, 2],
            betrayed: 2,
            badpref: 3,
          },
          b: {},
        },
        tb: {},
        tc: { refines: [new LayerReference({ layer: asLayerName("ta") })] },
      } });
      const violated = ({ address, expected, read }: { address: string; expected: string; read: string }) => ({
        kind: "expectation-violated",
        fact: {
          code: "expectation-violated",
          parameters: { layer: "ta", address, expected, read },
        },
      });
      const outcome = domain.validation.validateSpace({
        space,
        layerNames: [asLayerName("ta"), asLayerName("tb"), asLayerName("tc")],
      });
      kit.equal({
        name: "V3: every betrayed expectation is a verdict - the path that reads nothing, the scalar that changed, the null that is not null",
        actual: outcome.verdicts,
        expected: [
          violated({ address: "a/pref", expected: "@ta/b", read: "null" }),
          violated({ address: "a/betrayed", expected: "5", read: "2" }),
          violated({ address: "a/badpref", expected: "@ta/b", read: "3" }),
          violated({ address: "a/two", expected: "null", read: "2" }),
        ],
      });
      kit.equal({
        name: "V3: the statistics count every replayed test and every betrayal",
        actual: [outcome.statistics.tests, outcome.statistics.betrayed],
        expected: [8, 4],
      });
      const solo = domain.validation.validateSpace({ space, layerNames: [asLayerName("tc")] });
      kit.equal({
        name: "V3: an inherited test never replays at the inheriting layer",
        actual: solo.statistics.tests,
        expected: 0,
      });
      // The reading of one expectation, measured directly.
      kit.isTrue({
        name: "V3: a scalar read against a null expectation betrays",
        ok: domain.validation.readMatchesExpectation({ read: 2, expectation: null }) === false,
        detail: "read 2 against null",
      });
      kit.isTrue({
        name: "V3: the null read against the null expectation holds",
        ok: domain.validation.readMatchesExpectation({ read: null, expectation: null }) === true,
        detail: "read null against null",
      });
      kit.equal({
        name: "V3: a path expectation formats as its address",
        actual: domain.validation.formatExpectation(new PathReference({ anchor: asLayerName("ta"), path: asLayerPath(["b"]) })),
        expected: "@ta/b",
      });
    },
  },
  {
    id: "V4",
    title: "an unreadable couple is a verdict, never a silence",
    run: ({ kit, domain }) => {
      const space = domain.makeSpace({ trees: {
        ua: { "check-definitions": { lv: { level: "instance", condition: null, judgments: [] } } },
        ub: {
          "check-definitions": {
            mc: {
              level: "root",
              condition: null,
              judgments: [{ when: "true", formula: "forall e in edges: e", message: "mc" }],
            },
          },
        },
        uc: {
          "check-definitions": {
            uf: {
              level: "root",
              condition: null,
              judgments: [{ when: null, formula: "forall e in (( edges", message: "uf" }],
            },
          },
        },
        ud: {
          "check-definitions": {
            to: {
              level: "root",
              condition: null,
              judgments: [{ when: null, formula: "forall e in edges: e", message: "out: {zz}" }],
            },
          },
        },
      } });
      const outcome = domain.validation.validateSpace({
        space,
        layerNames: ["ua", "ub", "uc", "ud"].map(asLayerName),
      });
      kit.equal({
        name: "V4: the four unreadable kinds are four verdicts, each with its detail",
        actual: outcome.verdicts,
        expected: [
          {
            kind: "unsupported-level",
            fact: { code: "unsupported-level", parameters: { where: "ua::.", name: "lv", level: "instance" } },
          },
          {
            kind: "missing-condition",
            fact: { code: "missing-condition", parameters: { where: "ub::.", name: "mc" } },
          },
          {
            kind: "unreadable-formula",
            fact: { code: "unreadable-formula", parameters: { tag: "uf", detail: "formula: expected a name, got '('" } },
          },
          {
            kind: "template-out-of-scope",
            fact: { code: "template-out-of-scope", parameters: { name: "to", term: "zz" } },
          },
        ],
      });
      kit.equal({
        name: "V4: every couple is judged for readability exactly once",
        actual: outcome.statistics.couples,
        expected: 4,
      });
    },
  },
  {
    id: "S1",
    title: "the registry data and the kernel's algorithms answer for each other",
    run: ({ kit, domain }) => {
      // A space without the registry reads an empty registry: the
      // existence of a contract comes from the data, never from the
      // algorithm table.
      const bare = domain.makeSpace({ trees: { sa: { checks: ["simple"] } } });
      kit.equal({
        name: "S1: a space without the registry layer reads an empty registry",
        actual: domain.checks.registryContractsOf({ space: bare }),
        expected: {},
      });
      kit.equal({
        name: "S1: every algorithm answers to no contract - the seam lint inventories the nine, in the table's order",
        actual: domain.checks.registryAuditOf({ space: bare }),
        expected: [
          { kind: "algorithm-without-contract", tag: "containers" },
          { kind: "algorithm-without-contract", tag: "cardinality" },
          { kind: "algorithm-without-contract", tag: "simple" },
          { kind: "algorithm-without-contract", tag: "nonempty" },
          { kind: "algorithm-without-contract", tag: "sperner" },
          { kind: "algorithm-without-contract", tag: "k-partite" },
          { kind: "algorithm-without-contract", tag: "oriented" },
          { kind: "algorithm-without-contract", tag: "dag" },
          { kind: "algorithm-without-contract", tag: "arbre" },
        ],
      });
      // A contract without an algorithm: the ghost label. The spread
      // base is the registry's own specification - a RawValue at the
      // type level, a dictionary at runtime; the guard spells the
      // narrowing the checker demands.
      const contractsBase = registryTrees()["check-registry"]?.["specification"];
      const ghost = domain.makeSpace({ trees: {
        "check-registry": {
          specification: {
            ...(isDictionary(contractsBase) ? contractsBase : {}),
            ghost: registryContractOf({ level: "root" }),
          },
        },
        sb: {},
      } });
      kit.equal({
        name: "S1: a contract without an algorithm is the lint's other divergence",
        actual: domain.checks.registryAuditOf({ space: ghost }),
        expected: [{ kind: "contract-without-algorithm", tag: "ghost" }],
      });
      // An unreadable contract record: the divergence names the
      // unreadable field.
      const unreadable = domain.makeSpace({ trees: {
        "check-registry": {
          specification: { containers: registryContractOf({ level: "root" }), weird: { level: "bogus" } },
        },
        sc: {},
      } });
      kit.equal({
        name: "S1: an unreadable contract is a divergence naming the unreadable field",
        actual: domain.checks.registryAuditOf({ space: unreadable }),
        expected: [
          { kind: "algorithm-without-contract", tag: "cardinality" },
          { kind: "algorithm-without-contract", tag: "simple" },
          { kind: "algorithm-without-contract", tag: "nonempty" },
          { kind: "algorithm-without-contract", tag: "sperner" },
          { kind: "algorithm-without-contract", tag: "k-partite" },
          { kind: "algorithm-without-contract", tag: "oriented" },
          { kind: "algorithm-without-contract", tag: "dag" },
          { kind: "algorithm-without-contract", tag: "arbre" },
          { kind: "contract-unreadable", tag: "weird", where: "level" },
        ],
      });
    },
  },
  {
    id: "F1",
    title: "a sentence that exhausts its budget never judges in silence",
    run: ({ kit, domain }) => {
      const space = domain.makeSpace({ trees: {
        fa: {
          vertices: { v1: {}, v2: {} },
          edges: {
            e1: {
              arrows: {
                a1: { vertex: new PathReference({ anchor: asLayerName("fa"), path: asLayerPath(["vertices", "v1"]) }) },
                a2: { vertex: new PathReference({ anchor: asLayerName("fa"), path: asLayerPath(["vertices", "v2"]) }) },
              },
            },
            e2: {
              arrows: {
                b1: { vertex: new PathReference({ anchor: asLayerName("fa"), path: asLayerPath(["vertices", "v1"]) }) },
              },
            },
          },
        },
      } });
      const parsed = domain.formulas.tryParseFormula(
        "forall e1, e2 in edges: forall a1, a2 in e1/arrows: a1/vertex = a2/vertex",
      );
      if (!("formula" in parsed)) {
        kit.isTrue({ name: "F1: the sentence parses", ok: false, detail: "error" in parsed ? parsed.error : "" });
        return;
      }
      kit.isTrue({ name: "F1: the sentence parses", ok: true });
      const view = new AddressView({ layer: asLayerName("fa"), path: asLayerPath([]) });
      const exhausted = domain.formulas.evaluateFormula({ space, view, formula: parsed.formula, budget: 3 });
      kit.equal({
        name: "F1: the exhausted evaluation judges nothing and says it",
        actual: [exhausted.ok, exhausted.failures.length, exhausted.exhausted],
        expected: [true, 0, true],
      });
      const full = domain.formulas.evaluateFormula({ space, view, formula: parsed.formula });
      kit.equal({
        name: "F1: within the budget the sentence ships ALL its falsifying assignments",
        actual: [full.ok, full.failures.length, full.exhausted],
        expected: [false, 4, false],
      });
      // An ill-formed sentence never judges: the FO walk records the
      // diagnostic, the execution withdraws.
      const unreadable = domain.makeSpace({ trees: {
        fb: {
          checks: ["bad"],
          "check-definitions": {
            bad: {
              level: "root",
              condition: null,
              judgments: [{ when: null, formula: "forall e in (( edges", message: "bad: {e}" }],
            },
          },
        },
      } });
      kit.equal({
        name: "F1: an ill-formed sentence never judges",
        actual: domain.checks.runChecksFirstOrder({ space: unreadable, layer: asLayerName("fb") }),
        expected: [],
      });
      kit.isTrue({
        name: "F1: the ill-formed sentence records its diagnostic",
        ok: unreadable.diagnostics.some((diagnostic) => diagnostic.kind === "unreadable-formula"),
        detail: JSON.stringify(unreadable.diagnostics),
      });
    },
  },
  {
    id: "C5",
    title: "the desugaring pass writes what the writer would have written, once",
    run: ({ kit, domain }) => {
      const work = dzTrees();
      domain.desugaring.desugarSpace(domain.makeSpace({ trees: work }));
      // The hand-written counterpart: the same trees with every copy
      // the pass makes pre-written as an explicit refinement.
      const explicit: Record<string, RawTree> = {
        "dz-a": {
          implicits: [new PathReference({ anchor: asLayerName("dz-z"), path: asLayerPath(["q"]) })],
          c: { refines: [new PathReference({ anchor: asLayerName("dz-z"), path: asLayerPath(["q"]) })] },
        },
        "dz-z": { q: { implicits: [new PathReference({ anchor: asLayerName("dz-w"), path: asLayerPath([]) })] } },
        "dz-b": {
          refines: [new LayerReference({ layer: asLayerName("dz-a") }), new LayerReference({ layer: asLayerName("dz-z") })],
          mid: {
            d: {
              refines: [
                new PathReference({ anchor: asLayerName("dz-a"), path: asLayerPath(["c"]) }),
                new PathReference({ anchor: asLayerName("dz-w"), path: asLayerPath([]) }),
              ],
              e: { refines: [new PathReference({ anchor: asLayerName("dz-w"), path: asLayerPath([]) })] },
            },
            refines: [new PathReference({ anchor: asLayerName("dz-z"), path: asLayerPath(["q"]) })],
          },
        },
      };
      kit.equal({
        name: "C5: the desugared worked example IS its hand-written counterpart, full tree",
        actual: snapshotTrees(work),
        expected: snapshotTrees(explicit),
      });
      const snapshot = snapshotTrees(work);
      domain.desugaring.desugarSpace(domain.makeSpace({ trees: work }));
      kit.equal({
        name: "C5: a second pass copies nothing (idempotence, full tree)",
        actual: snapshotTrees(work),
        expected: snapshot,
      });
      // The desugared assembly and the hand-written one answer
      // identically: closures, keys and reads, address by address -
      // both measured on fresh spaces, never on the polluted memo.
      kit.equal({
        name: "C5: the desugared space and the hand-written one answer identically",
        actual: dzAnswersOf(domain.makeSpace({ trees: work })),
        expected: dzAnswersOf(domain.makeSpace({ trees: explicit })),
      });
    },
  },
  {
    id: "C6",
    title: "the two strates of the checks agree, order and format included",
    run: ({ kit, domain }) => {
      const trees = assemble(C6_SOURCE);
      const space = domain.makeSpace({ trees: trees });
      // The algorithmic strate: exact lines, exact order, exact format.
      kit.equal({
        name: "C6: the set probe's algorithmic errors - repeated vertex, multiple edge, empty edge",
        actual: domain.checks.runChecks({ space, layer: asLayerName("c6set") }),
        expected: [
          "c6set::. - simple: repeated vertex (e1 : c6set::vertices/v1)",
          "c6set::. - simple: multiple edge (e2 == e3 : {c6set::vertices/v3, c6set::vertices/v2})",
          "c6set::. - nonempty: empty edge (e4)",
        ],
      });
      kit.equal({
        name: "C6: the ordered probe's algorithmic errors - the loop and the parallel arcs, the 2-cycle legal",
        actual: domain.checks.runChecks({ space, layer: asLayerName("c6ord") }),
        expected: [
          "c6ord::. - simple: loop (l1 : c6ord::vertices/v1)",
          "c6ord::. - simple: multiple edge (p1 == p2 : (c6ord::vertices/v1, c6ord::vertices/v2))",
        ],
      });
      kit.equal({
        name: "C6: the antichain probe's algorithmic error - containment, directed",
        actual: domain.checks.runChecks({ space, layer: asLayerName("c6antichain") }),
        expected: ["c6antichain::. - sperner: e1 contains e2"],
      });
      kit.equal({
        name: "C6: a label carried by two sources of one closure judges once",
        actual: domain.checks.runChecks({ space, layer: asLayerName("c6twice") }),
        expected: ["c6twice::. - sperner: e1 contains e2"],
      });
      // The declarative strate: the same causes judged by the couples,
      // ALL the falsifying assignments shipped, rendered in place.
      const messagesOf = (probe: string): string[] =>
        domain.checks.runChecksFirstOrder({ space, layer: asLayerName(probe) }).map((judgment) => judgment.message);
      const repeated = "simple: repeated vertex (e1 : c6set::vertices/v1)";
      kit.equal({
        name: "C6: a falsified sentence ships ALL its witnesses - 11 judgments on the set probe",
        actual: messagesOf("c6set"),
        expected: [
          repeated,
          repeated,
          repeated,
          repeated,
          "simple: repeated vertex (e1 : c6set::vertices/v1)",
          "simple: repeated vertex (e1 : c6set::vertices/v1)",
          "simple: repeated vertex (e1 : c6set::vertices/v1)",
          "simple: repeated vertex (e1 : c6set::vertices/v1)",
          "simple: multiple edge (e2 == e3)",
          "simple: multiple edge (e3 == e2)",
          "nonempty: empty edge (e4)",
        ],
      });
      const parallel = "simple: multiple edge (p1 == p2 : (c6ord::vertices/v1, c6ord::vertices/v2))";
      kit.equal({
        name: "C6: 13 judgments on the ordered probe, the symmetric pairs both shipped",
        actual: messagesOf("c6ord"),
        expected: [
          "simple: loop (l1 : c6ord::vertices/v1)",
          parallel,
          parallel,
          parallel,
          parallel,
          parallel,
          parallel,
          "simple: multiple edge (p2 == p1 : (c6ord::vertices/v1, c6ord::vertices/v2))",
          "simple: multiple edge (p2 == p1 : (c6ord::vertices/v1, c6ord::vertices/v2))",
          "simple: multiple edge (p2 == p1 : (c6ord::vertices/v1, c6ord::vertices/v2))",
          "simple: multiple edge (p2 == p1 : (c6ord::vertices/v1, c6ord::vertices/v2))",
          "simple: multiple edge (p2 == p1 : (c6ord::vertices/v1, c6ord::vertices/v2))",
          "simple: multiple edge (p2 == p1 : (c6ord::vertices/v1, c6ord::vertices/v2))",
        ],
      });
      kit.equal({
        name: "C6: the antichain probe's declarative judgments ship the same cause twice over",
        actual: messagesOf("c6antichain"),
        expected: ["sperner: edge e2 contained in e1", "sperner: edge e2 contained in e1"],
      });
      kit.equal({
        name: "C6: the double-carry probe judges its label once, declaratively too",
        actual: messagesOf("c6twice"),
        expected: ["sperner: edge e2 contained in e1", "sperner: edge e2 contained in e1"],
      });
      // The strates agree, cause by cause: the normalized causes of
      // the algorithmic errors equal the declarative ones,
      // deduplicated - the FO walk ships the symmetric pairs twice.
      for (const probe of ["c6set", "c6ord", "c6antichain", "c6twice"]) {
        const algorithmic = domain.checks
          .runChecks({ space, layer: asLayerName(probe) })
          .map((line) => causeOf(line.slice(line.indexOf(" - ") + 3)))
          .sort();
        const declarative = [
          ...new Set(
            domain.checks
              .runChecksFirstOrder({ space, layer: asLayerName(probe) })
              .map((judgment) => causeOf(judgment.message)),
          ),
        ].sort();
        kit.equal({
          name: "C6: the two strates agree on " + probe + ", cause by cause",
          actual: algorithmic,
          expected: declarative,
        });
      }
      // The answers do not depend on the walk's history: the reruns
      // and a fresh space answer identically, no line repeats.
      const firstAlgorithmic = domain.checks.runChecks({ space, layer: asLayerName("c6set") });
      kit.isTrue({
        name: "C6: no algorithmic line repeats (the walk deduplicates by address and label)",
        ok: new Set(firstAlgorithmic).size === firstAlgorithmic.length,
        detail: JSON.stringify(firstAlgorithmic),
      });
      kit.equal({
        name: "C6: the algorithmic rerun answers identically",
        actual: domain.checks.runChecks({ space, layer: asLayerName("c6set") }),
        expected: firstAlgorithmic,
      });
      const firstDeclarative = domain.checks.runChecksFirstOrder({ space, layer: asLayerName("c6set") });
      kit.equal({
        name: "C6: the declarative rerun answers identically",
        actual: domain.checks.runChecksFirstOrder({ space, layer: asLayerName("c6set") }),
        expected: firstDeclarative,
      });
      kit.equal({
        name: "C6: a fresh space answers identically",
        actual: domain.checks.runChecks({ space: domain.makeSpace({ trees: assemble(C6_SOURCE) }), layer: asLayerName("c6set") }),
        expected: firstAlgorithmic,
      });
      // The message template renders the witnesses in place, through
      // the formulas module directly: `{x}` the member's key, `{x*}`
      // the address tuple.
      const parsed = domain.formulas.tryParseFormula(
        "forall e in edges: forall a1, a2 in e/arrows: (not a1/vertex) or (not a2/vertex) or (a1 = a2) or (a1/vertex != a2/vertex)",
      );
      if (!("formula" in parsed)) {
        kit.isTrue({ name: "C6: the repeated-vertex sentence parses", ok: false, detail: "unreadable" });
        return;
      }
      const evaluation = domain.formulas.evaluateFormula({
        space,
        view: new AddressView({ layer: asLayerName("c6set"), path: asLayerPath([]) }),
        formula: parsed.formula,
      });
      const witness = evaluation.failures[0];
      if (witness === undefined) {
        kit.isTrue({
          name: "C6: the repeated-vertex sentence ships its first witness",
          ok: false,
          detail: JSON.stringify(evaluation),
        });
      } else {
        kit.equal({
          name: "C6: the rendered message names the witness's address, not its key",
          actual: domain.formulas.renderJudgmentMessage({
            space,
            view: new AddressView({ layer: asLayerName("c6set"), path: asLayerPath([]) }),
            message: "simple: repeated vertex ({e} : {a1/vertex*})",
            assignment: witness,
          }),
          expected: "simple: repeated vertex (e1 : c6set::vertices/v1)",
        });
      }
      // The probe world validates clean: the registry covers every
      // label, every couple reads, no redefinition.
      const outcome = domain.validation.validateSpace({
        space,
        layerNames: [
          "check-registry",
          "c6base",
          "c6spernerdef",
          "c6spernerdef2",
          "c6obase",
          "c6set",
          "c6ord",
          "c6antichain",
          "c6twice",
        ].map(asLayerName),
      });
      kit.equal({
        name: "C6: the probe world validates clean",
        actual: outcome.verdicts,
        expected: [],
      });
      kit.equal({
        name: "C6: every couple of the probe world reads",
        actual: [outcome.statistics.couples, outcome.statistics.labels],
        expected: [4, 20],
      });
    },
  },
  {
    id: "D1",
    title: "the template of one path: a glyphs block is whole at its nearest source, a single-glyph template merges field by field",
    run: ({ kit, domain }) => {
      const space = domain.makeSpace({ trees: assemble(DV_SOURCE) });
      // The template of the generic lens: one circle, as written.
      kit.equal({
        name: "D1: the generic lens's template is its own circle",
        actual: templateOf({ domain, space, lens: "dv-generic", segments: ["specification", "thing_type"] }),
        expected: [{ fill: "#ffffff", shape: "circle" }],
      });
      // The partial override inherits the parent's fields, the child
      // winning each: a lone fill keeps the circle shape - no empty
      // glyph (issue #287, probe form).
      kit.equal({
        name: "D1: a partial override inherits the parent's shape, the child wins each field",
        actual: templateOf({ domain, space, lens: "dv-lens", segments: ["specification", "thing_type"] }),
        expected: [{ fill: "#ff0000", shape: "circle" }],
      });
      // A glyphs block is read WHOLE at its nearest defining source:
      // the child's two glyphs in their written order, the parent's
      // circle not merged in.
      kit.equal({
        name: "D1: a child glyphs block wins whole, glyph order preserved",
        actual: templateOf({ domain, space, lens: "dv-multi", segments: ["specification", "thing_type"] }),
        expected: [
          { fill: "#00ff00", shape: "circle" },
          { stroke: "#000000", shape: "box" },
        ],
      });
      // The guarded template merges like any single-glyph template -
      // the guard travels beside the display, never inside it.
      kit.equal({
        name: "D1: the guarded lens's template merges cleanly",
        actual: templateOf({ domain, space, lens: "dv-guarded", segments: ["specification", "thing_type"] }),
        expected: [{ fill: "#00ffff", shape: "ellipse" }],
      });
      // The nearest block wins whole even when empty: the parent's
      // circle does not come back.
      kit.equal({
        name: "D1: the nearest glyphs block wins whole, empty included",
        actual: templateOf({ domain, space, lens: "dv-empty", segments: ["specification", "thing_type"] }),
        expected: [],
      });
      // An unknown shape is not a glyph: the merged template carries
      // no drawable member, and the narrowing says so.
      kit.equal({
        name: "D1: an unknown shape narrows to no glyph",
        actual: templateOf({ domain, space, lens: "dv-unknown", segments: ["specification", "thing_type"] }),
        expected: [],
      });
      // The glyph vocabulary, read form by form: a single-glyph
      // template is itself, a glyphs block is its members in order,
      // a raw array is its items, invalid glyphs dropped, a non-
      // display narrows to nothing.
      kit.equal({
        name: "D1: a single-glyph template reads as one glyph",
        actual: domain.display.glyphListOf({ fill: "#ffffff", shape: "circle" }),
        expected: [{ fill: "#ffffff", shape: "circle" }],
      });
      kit.equal({
        name: "D1: a glyphs block reads as its members, in order",
        actual: domain.display.glyphListOf({ glyphs: { a: { shape: "box" }, b: { shape: "line", arrow: "plain" } } }),
        expected: [{ shape: "box" }, { shape: "line", arrow: "plain" }],
      });
      kit.equal({
        name: "D1: a raw array reads item by item, the invalid dropped",
        actual: domain.display.glyphListOf([{ shape: "circle" }, { shape: "hexagon" }]),
        expected: [{ shape: "circle" }],
      });
      kit.equal({
        name: "D1: a non-display narrows to no glyph",
        actual: domain.display.glyphListOf("ellipse"),
        expected: [],
      });
      // The members of the closed vocabulary keep their own fields;
      // a display function stays DATA (the compiled __fn
      // dictionary), never evaluated here.
      kit.equal({
        name: "D1: a line glyph keeps its arrow and ports",
        actual: domain.display.asGlyph({ stroke: "#111111", shape: "line", arrow: "plain", ports: 2 }),
        expected: { stroke: "#111111", shape: "line", arrow: "plain", ports: 2 },
      });
      kit.equal({
        name: "D1: a circle's radius may be a display function, kept as data",
        actual: domain.display.asGlyph({ shape: "circle", r: { __fn: { params: [], code: "5" } } }),
        expected: { shape: "circle", r: { params: [], code: "5" } },
      });
      kit.equal({
        name: "D1: an unknown shape is not a glyph (the narrowing)",
        actual: domain.display.asGlyph({ shape: "hexagon" }),
        expected: null,
      });
      kit.equal({
        name: "D1: a display function narrows from its compiled form",
        actual: domain.display.asDisplayFunction({ __fn: { params: ["x"], code: "x + 1" } }),
        expected: { params: ["x"], code: "x + 1" },
      });
      kit.equal({
        name: "D1: a broken display function narrows to nothing",
        actual: domain.display.asDisplayFunction({ __fn: { params: "x", code: "y" } }),
        expected: null,
      });
      kit.equal({
        name: "D1: a plain value is not a display function",
        actual: domain.display.asDisplayFunction(5),
        expected: null,
      });
    },
  },
  {
    id: "D2",
    title: "the first winning guard takes the node - the entries walk child-first",
    run: ({ kit, domain }) => {
      const space = domain.makeSpace({ trees: assemble(DV_SOURCE) });
      // The entries of the guarded child, in walk order: the child's
      // guarded box, the parent's guarded ellipse, the generic
      // unguarded circle - then the same three inherited along the
      // special_type path (its closure crosses thing_type's chain).
      kit.equal({
        name: "D2: the guarded child's entries walk child-first, guards beside their displays",
        actual: entrySummary(entriesOf({ domain, space, lens: "dv-child" })),
        expected: [
          ["specification/thing_type", ["box"], "compare"],
          ["specification/thing_type", ["ellipse"], "compare"],
          ["specification/thing_type", ["circle"], null],
          ["specification/special_type", ["box"], "compare"],
          ["specification/special_type", ["ellipse"], "compare"],
          ["specification/special_type", ["circle"], null],
        ],
      });
      // The node mark = 2 satisfies both guards: the CHILD's entry
      // wins - the first winning guard, not the strictest.
      kit.equal({
        name: "D2: two guards hold and the child's entry wins",
        actual: drawnOf({ domain, space, lens: "dv-child", layer: "dv-model", segments: ["things", "t1"] }),
        expected: {
          glyphs: [{ fill: "#ff00ff", shape: "box" }],
          guarded: true,
          hit: [["dv-scheme", ["specification", "thing_type"]]],
        },
      });
      kit.equal({
        name: "D2: mark = 3 satisfies the child's guard too",
        actual: drawnOf({ domain, space, lens: "dv-child", layer: "dv-model", segments: ["things", "t4"] }),
        expected: {
          glyphs: [{ fill: "#ff00ff", shape: "box" }],
          guarded: true,
          hit: [["dv-scheme", ["specification", "thing_type"]]],
        },
      });
      // The closed-set guard: a member of the set, a non-member.
      kit.equal({
        name: "D2: the member guard holds on a member of its closed set",
        actual: drawnOf({ domain, space, lens: "dv-member", layer: "dv-model", segments: ["things", "t4"] }),
        expected: {
          glyphs: [{ fill: "#ffff00", shape: "rectangle" }],
          guarded: true,
          hit: [["dv-scheme", ["specification", "thing_type"]]],
        },
      });
      kit.equal({
        name: "D2: the member guard does not hold on a non-member",
        actual: drawnOf({ domain, space, lens: "dv-member", layer: "dv-model", segments: ["things", "t1"] }),
        expected: {
          glyphs: [{ fill: "#ffffff", shape: "circle" }],
          guarded: false,
          hit: [["dv-scheme", ["specification", "thing_type"]]],
        },
      });
      // The presence guard is presence, not truthiness: mark = 0 is
      // absent from nobody - the zero value is present.
      kit.equal({
        name: "D2: presence holds on the value zero (presence is not truthiness)",
        actual: drawnOf({ domain, space, lens: "dv-present", layer: "dv-model", segments: ["things", "t2"] }),
        expected: {
          glyphs: [{ fill: "#654321", shape: "ellipse" }],
          guarded: true,
          hit: [["dv-scheme", ["specification", "thing_type"]]],
        },
      });
    },
  },
  {
    id: "D3",
    title: "when no guard holds, the most recent guard's fall leaves the node to the unguarded fallback",
    run: ({ kit, domain }) => {
      const space = domain.makeSpace({ trees: assemble(DV_SOURCE) });
      // mark = 0 fails the child's guard, holds the parent's: the
      // parent's guarded entry dresses the node.
      kit.equal({
        name: "D3: the child's guard falls, the parent's holds",
        actual: drawnOf({ domain, space, lens: "dv-child", layer: "dv-model", segments: ["things", "t2"] }),
        expected: {
          glyphs: [{ fill: "#00ffff", shape: "ellipse" }],
          guarded: true,
          hit: [["dv-scheme", ["specification", "thing_type"]]],
        },
      });
      // No mark at all: every guard falls, the generic unguarded
      // entry dresses the node.
      kit.equal({
        name: "D3: no guard holds, the unguarded generic entry dresses the node",
        actual: drawnOf({ domain, space, lens: "dv-child", layer: "dv-model", segments: ["things", "t3"] }),
        expected: {
          glyphs: [{ fill: "#ffffff", shape: "circle" }],
          guarded: false,
          hit: [["dv-scheme", ["specification", "thing_type"]]],
        },
      });
      kit.equal({
        name: "D3: a guard on an absent key retains nothing (presence form)",
        actual: drawnOf({ domain, space, lens: "dv-present", layer: "dv-model", segments: ["things", "t3"] }),
        expected: {
          glyphs: [{ fill: "#ffffff", shape: "circle" }],
          guarded: false,
          hit: [["dv-scheme", ["specification", "thing_type"]]],
        },
      });
      // The audit over the whole container: eight members, all
      // dressed, three by a guard (t1, t2, t4 - the numbers).
      kit.equal({
        name: "D3: the dressing audit counts the container, dressed and guarded",
        actual: domain.display.dressingCountOf({
          space,
          lens: asLayerName("dv-child"),
          model: asLayerName("dv-model"),
          container: "things",
        }),
        expected: { total: 8, dressed: 8, guarded: 3 },
      });
      // A container the model does not carry: no audit, never a
      // crash, never a silent zero.
      kit.equal({
        name: "D3: a missing container answers no audit",
        actual: domain.display.dressingCountOf({
          space,
          lens: asLayerName("dv-child"),
          model: asLayerName("dv-model"),
          container: "nothere",
        }),
        expected: null,
      });
    },
  },
  {
    id: "D4",
    title: "the fallback is the most specific unguarded entry - order-invariant where specificity decides, the first stays on an incomparable tie",
    run: ({ kit, domain }) => {
      const space = domain.makeSpace({ trees: assemble(DV_SOURCE) });
      // The special entry covers the generic one (special_type refines
      // thing_type): the special box wins.
      kit.equal({
        name: "D4: the more specific unguarded entry wins",
        actual: drawnOf({ domain, space, lens: "dv-specific", layer: "dv-model-s", segments: ["things", "s1"] }),
        expected: {
          glyphs: [{ fill: "#ffaa00", shape: "box" }],
          guarded: false,
          hit: [["dv-scheme", ["specification", "special_type"]]],
        },
      });
      // The same answers under the other key order (the generic
      // redeclared first): specificity, not order, decides.
      kit.equal({
        name: "D4: the same winner under the other key order - the answer is order-invariant",
        actual: drawnOf({ domain, space, lens: "dv-order", layer: "dv-model-s", segments: ["things", "s1"] }),
        expected: {
          glyphs: [{ fill: "#ffaa00", shape: "box" }],
          guarded: false,
          hit: [["dv-scheme", ["specification", "special_type"]]],
        },
      });
      // The incomparable tie: the node's chain carries two types
      // neither of which covers the other - the FIRST entry stays
      // (the order is the semantics, ADR-0100).
      kit.equal({
        name: "D4: on an incomparable tie the first entry stays",
        actual: drawnOf({ domain, space, lens: "dv-tie", layer: "dv-model-t", segments: ["things", "u1"] }),
        expected: {
          glyphs: [{ shape: "line", arrow: "plain" }],
          guarded: false,
          hit: [["dv-par", ["specification", "other_type"]]],
        },
      });
      kit.equal({
        name: "D4: the permuted tie answers the other first entry (the order is the semantics)",
        actual: drawnOf({ domain, space, lens: "dv-tie-perm", layer: "dv-model-t", segments: ["things", "u1"] }),
        expected: {
          glyphs: [{ fill: "#ffffff", shape: "circle" }],
          guarded: false,
          hit: [["dv-scheme", ["specification", "thing_type"]]],
        },
      });
    },
  },
  {
    id: "D5",
    title: "the kernel stays total: absent keys, non-numbers, broken paths, unknown shapes - never a crash, never a silent dress",
    run: ({ kit, domain }) => {
      const space = domain.makeSpace({ trees: assemble(DV_SOURCE) });
      // A comparison on a non-number does not hold - not a crash,
      // not a coercion: the fallback dresses the node.
      kit.equal({
        name: "D5: a comparison on the string \"3\" does not hold",
        actual: drawnOf({ domain, space, lens: "dv-guarded", layer: "dv-model", segments: ["things", "u2"] }),
        expected: {
          glyphs: [{ fill: "#ffffff", shape: "circle" }],
          guarded: false,
          hit: [["dv-scheme", ["specification", "thing_type"]]],
        },
      });
      // A multi-segment guard path descends the address views.
      kit.equal({
        name: "D5: a multi-segment guard path descends the sub-address",
        actual: drawnOf({ domain, space, lens: "dv-deep", layer: "dv-model", segments: ["things", "w1"] }),
        expected: {
          glyphs: [{ fill: "#123456", shape: "ellipse" }],
          guarded: true,
          hit: [["dv-scheme", ["specification", "thing_type"]]],
        },
      });
      // A scalar intermediate breaks the path: the guard does not
      // hold, the node falls back.
      kit.equal({
        name: "D5: a scalar intermediate breaks the guard path",
        actual: drawnOf({ domain, space, lens: "dv-deep", layer: "dv-model", segments: ["things", "w2"] }),
        expected: {
          glyphs: [{ fill: "#ffffff", shape: "circle" }],
          guarded: false,
          hit: [["dv-scheme", ["specification", "thing_type"]]],
        },
      });
      // The unknown shape contributes no entry of its own: only the
      // inherited circles remain, and the generic lens dresses.
      kit.equal({
        name: "D5: an unknown shape template contributes no entry",
        actual: entrySummary(entriesOf({ domain, space, lens: "dv-unknown" })),
        expected: [
          ["specification/thing_type", ["circle"], null],
          ["specification/special_type", ["circle"], null],
        ],
      });
      kit.equal({
        name: "D5: an unknown shape never dresses - the generic entry does",
        actual: drawnOf({ domain, space, lens: "dv-unknown", layer: "dv-model", segments: ["things", "w3"] }),
        expected: {
          glyphs: [{ fill: "#ffffff", shape: "circle" }],
          guarded: false,
          hit: [["dv-scheme", ["specification", "thing_type"]]],
        },
      });
      kit.equal({
        name: "D5: an empty glyphs block contributes no entry either",
        actual: drawnOf({ domain, space, lens: "dv-empty", layer: "dv-model", segments: ["things", "w3"] }),
        expected: {
          glyphs: [{ fill: "#ffffff", shape: "circle" }],
          guarded: false,
          hit: [["dv-scheme", ["specification", "thing_type"]]],
        },
      });
      // The guard narrowing: the three kinds read, everything else -
      // a broken kind, a bad path, an unknown operator - is no guard.
      kit.equal({
        name: "D5: the three guard kinds narrow from their compiled forms",
        actual: [
          domain.display.asDisplayGuard({ kind: "presence", path: ["accepting"] }),
          domain.display.asDisplayGuard({ kind: "member", path: ["mark"], values: [1, 3] }),
          domain.display.asDisplayGuard({ kind: "compare", path: ["mark"], operator: ">", value: 0 }),
        ],
        expected: [
          { kind: "presence", path: ["accepting"] },
          { kind: "member", path: ["mark"], values: [1, 3] },
          { kind: "compare", path: ["mark"], operator: ">", value: 0 },
        ],
      });
      kit.equal({
        name: "D5: a broken guard narrows to nothing",
        actual: [
          domain.display.asDisplayGuard({ kind: "wat", path: ["x"] }),
          domain.display.asDisplayGuard({ kind: "presence", path: "accepting" }),
          domain.display.asDisplayGuard({ kind: "compare", path: ["mark"], operator: "~", value: 0 }),
          domain.display.asDisplayGuard("mark"),
        ],
        expected: [null, null, null, null],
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

/** Assemble a corpus directory into the layer trees of one space. The
 * files parse and compile one by one, but the citation expansion runs
 * ONCE over the merged set: a citation crosses the files (its
 * template lives in another file), so the per-file assembly would
 * leave every cross-file equation unexpanded - the reader expands
 * the assembled corpus, never the fragments. */
const assembleCorpus = (directory: string): { trees: Record<string, RawTree>; replaced: string[] } => {
  const trees: Record<string, RawTree> = {};
  const replaced: string[] = [];
  let declarations: Declaration[] = [];
  for (const file of corpusLayerFiles(directory)) {
    const parsed = parseLanguage({ source: fs.readFileSync(file, "utf8") });
    if (parsed.diagnostics.length > 0) {
      throw new Error("corpus diagnostics in " + file + ": " + JSON.stringify(parsed.diagnostics));
    }
    const compiled = compileLanguage({ layers: parsed.layers });
    for (const name of Object.keys(compiled.layers)) {
      if (trees[name] !== undefined && !replaced.includes(name)) replaced.push(name);
      trees[name] = compiled.layers[name] as RawTree;
    }
    declarations = declarations.concat(compiled.declarations);
  }
  return { trees: expandCitations({ layerTrees: trees, declarations }), replaced: replaced.sort() };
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
  file: "space.ts" | "desugaring.ts" | "checks.ts" | "formulas.ts" | "validation.ts" | "display.ts";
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
    return { ...realDomain, makeSpace: module.makeSpace };
  }
  if (mutation.file === "desugaring.ts") {
    const module = (await import(moduleUrl)) as typeof import("../../src/domain/desugaring.ts");
    return { ...realDomain, desugaring: module };
  }
  if (mutation.file === "checks.ts") {
    const module = (await import(moduleUrl)) as typeof import("../../src/domain/checks.ts");
    return {
      ...realDomain,
      checks: {
        runChecks: module.runChecks,
        runChecksFirstOrder: module.runChecksFirstOrder,
        registryContractsOf: module.registryContractsOf,
        registryAuditOf: module.registryAuditOf,
        vacantChecksOf: module.vacantChecksOf,
      },
    };
  }
  if (mutation.file === "formulas.ts") {
    const module = (await import(moduleUrl)) as typeof import("../../src/domain/formulas.ts");
    return {
      ...realDomain,
      formulas: {
        tryParseFormula: module.tryParseFormula,
        canonicalFormula: module.canonicalFormula,
        evaluateFormula: module.evaluateFormula,
        renderJudgmentMessage: module.renderJudgmentMessage,
      },
    };
  }
  if (mutation.file === "display.ts") {
    const module = (await import(moduleUrl)) as typeof import("../../src/domain/display.ts");
    return {
      ...realDomain,
      display: {
        asDisplayFunction: module.asDisplayFunction,
        asGlyph: module.asGlyph,
        asDisplayGuard: module.asDisplayGuard,
        glyphListOf: module.glyphListOf,
        displayTemplateOf: module.displayTemplateOf,
        drawingEntriesOf: module.drawingEntriesOf,
        guardHolds: module.guardHolds,
        drawnGlyphsOf: module.drawnGlyphsOf,
        dressingCountOf: module.dressingCountOf,
      },
    };
  }
  const module = (await import(moduleUrl)) as typeof import("../../src/domain/validation.ts");
  return {
    ...realDomain,
    validation: {
      validateSpace: module.validateSpace,
      readMatchesExpectation: module.readMatchesExpectation,
      formatExpectation: module.formatExpectation,
    },
  };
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
  // ---- the wrong kernels of item 15 ---------------------------------------

  // checks.ts: the declarative walk loses its (address, label)
  // deduplication - the double-carry probe judges twice.
  {
    id: "C6-dedup",
    obligation: "C6",
    file: "checks.ts",
    find: [
      "      if (seen.has(deduplicationKey)) continue;",
      "      seen.add(deduplicationKey);",
      "      const conditionTrue =",
    ].join("\n"),
    replace: "        const conditionTrue =",
  },
  // checks.ts: an error line loses its address prefix.
  {
    id: "C6-prefix",
    obligation: "C6",
    file: "checks.ts",
    find: '    errors.push(addressRepresentation(address) + " - " + error);',
    replace: "    errors.push(error);",
  },
  // checks.ts: the registry reads from nowhere - every space answers
  // an empty registry.
  {
    id: "S1-anchor",
    obligation: "S1",
    file: "checks.ts",
    find: [
      '  const specification = layerTree["specification"];',
      "  if (!isDictionary(specification)) return contracts;",
    ].join("\n"),
    replace: ["  void layerTree;", "  return contracts;"].join("\n"),
  },
  // checks.ts: the seam lint stops answering for the algorithms.
  {
    id: "S1-algorithm",
    obligation: "S1",
    file: "checks.ts",
    find: '      divergences.push({ kind: "algorithm-without-contract", tag });',
    replace: "      void tag;",
  },
  // checks.ts: the ordered branch of simple flips - the directed
  // probe judges the wrong branch.
  {
    id: "C6-directed",
    obligation: "C6",
    file: "checks.ts",
    find: 'const directed = boundSlotValue({ space, view, slot: "ordered" }) === true;',
    replace: 'const directed = boundSlotValue({ space, view, slot: "ordered" }) !== true;',
  },
  // checks.ts: the conditional group of the vacancy inventory
  // resolves backwards.
  {
    id: "V1-swap",
    obligation: "V1",
    file: "checks.ts",
    find: '=== true ? "true" : "false"',
    replace: '=== true ? "false" : "true"',
  },
  // validation.ts: the inherited root vacancies stop answering.
  {
    id: "V1-filter",
    obligation: "V1",
    file: "validation.ts",
    find: 'if (vacancy.posed || (vacancy.level === LEVEL_ROOT && vacancy.address[1].length === 0)) {',
    replace: "if (vacancy.posed) {",
  },
  // validation.ts: a null expectation matches any read.
  {
    id: "V3-null",
    obligation: "V3",
    file: "validation.ts",
    find: "if (expectation === null) return read === null;",
    replace: "if (expectation === null) return true;",
  },
  // validation.ts: an unknown label stops answering.
  {
    id: "V3-unknown",
    obligation: "O15",
    file: "validation.ts",
    find: 'if (observation.contracts[tag] === undefined && !layerHasCoupleDefinition',
    replace: 'if (false && observation.contracts[tag] === undefined && !layerHasCoupleDefinition',
  },
  // validation.ts: a dead binding stops answering.
  {
    id: "V2-dead",
    obligation: "V2",
    file: "validation.ts",
    find: 'if (observation.slotContracts[tag]?.[slot] === LEVEL_INSTANCE) {',
    replace: "if (false) {",
  },
  // validation.ts: a divergent re-pose is tolerated - the couple is
  // silently replaced.
  {
    id: "V4-redefined",
    obligation: "O15",
    file: "validation.ts",
    find: "if (first.pose === pose || first.canonical === canonical) continue;",
    replace: "if (true) continue;",
  },
  // validation.ts: a template term out of scope stops answering.
  {
    id: "V4-scope",
    obligation: "V4",
    file: "validation.ts",
    find: "if (!scope.includes(template.term.variable)) {",
    replace: "if (false) {",
  },
  // formulas.ts: the budget exhausts in silence.
  {
    id: "F1-budget",
    obligation: "F1",
    file: "formulas.ts",
    find: [
      "    if (resolverSteps() + memberSteps > budget) {",
      "      exhausted = true;",
      "      return { ok: true, failures: [] };",
      "    }",
    ].join("\n"),
    replace: [
      "    if (resolverSteps() + memberSteps > budget) {",
      "      return { ok: true, failures: [] };",
      "    }",
    ].join("\n"),
  },
  // formulas.ts: the canonical identity stops renaming - alpha
  // equivalence is lost.
  {
    id: "O15-alpha",
    obligation: "O15",
    file: "formulas.ts",
    find: "    const renamed = CANONICAL_VARIABLE_PREFIX + counter;",
    replace: "const renamed = variable;",
  },
  // formulas.ts: a falsified forall ships one witness instead of
  // all of them.
  {
    id: "FO-witnesses",
    obligation: "F1",
    file: "formulas.ts",
    find: "    return { ok, failures };",
    replace: "    return { ok, failures: failures.slice(0, 1) };",
  },
  // formulas.ts: the address render degrades to the key render.
  {
    id: "FO-render",
    obligation: "C6",
    file: "formulas.ts",
    find: "      if (address) return addressRepresentation(concreteNodeOf({ space, view: value }));",
    replace:
      "if (address) return value.path.length ? (value.path[value.path.length - 1] ?? value.layer) : value.layer;",
  },
  // desugaring.ts: the copy deduplication inverts - the pass copies
  // only what is already there.
  {
    id: "C5-dedup",
    obligation: "C5",
    file: "desugaring.ts",
    find: "    if (!refinements.some((existing) => entriesEqual({ first: existing, second: entry }))) {",
    replace: "    if (refinements.some((existing) => entriesEqual({ first: existing, second: entry }))) {",
  },
  // display.ts: the field merge inverts - the parent wins each field,
  // the partial override loses its own.
  {
    id: "DV1-merge-inverted",
    obligation: "D1",
    file: "display.ts",
    find: "merged = { ...display, ...(merged ?? {}) };",
    replace: "merged = { ...(merged ?? {}), ...display };",
  },
  // display.ts: the glyphs of a block read in the reverse order.
  {
    id: "DV2-glyph-order",
    obligation: "D1",
    file: "display.ts",
    find: "        const glyph = asGlyph(glyphsBlock[key]);\n        if (glyph !== null) glyphs.push(glyph);",
    replace: "        const glyph = asGlyph(glyphsBlock[key]);\n        if (glyph !== null) glyphs.unshift(glyph);",
  },
  // display.ts: the guard walk takes the LAST winning guard instead of
  // the first.
  {
    id: "DV3-guard-reversed",
    obligation: "D2",
    file: "display.ts",
    find: "  for (const match of matches) {\n    if (match.guard !== null && guardHolds({ space, layer, path, guard: match.guard })) {",
    replace: "  for (const match of [...matches].reverse()) {\n    if (match.guard !== null && guardHolds({ space, layer, path, guard: match.guard })) {",
  },
  // display.ts: the closed-set membership inverts.
  {
    id: "DV4-member-inverted",
    obligation: "D2",
    file: "display.ts",
    find: "return guard.values.some((expected) => expected === read.value);",
    replace: "return guard.values.some((expected) => expected !== read.value);",
  },
  // display.ts: an absent key satisfies a presence guard.
  {
    id: "DV5-presence-unsatisfied",
    obligation: "D3",
    file: "display.ts",
    find: "    if (index === segments.length - 1) return { found: value !== null, value };",
    replace: "    if (index === segments.length - 1) return { found: true, value };",
  },
  // display.ts: the ordering comparisons coerce - no number check.
  {
    id: "DV6-compare-coerced",
    obligation: "D5",
    file: "display.ts",
    find: "  if (typeof left !== \"number\" || typeof right !== \"number\") return false;",
    replace: "  if (false) return false;",
  },
  // display.ts: the entry sources walk parent-first, so a parent's
  // guard wins over the child's.
  {
    id: "DV7-entries-reversed",
    obligation: "D2",
    file: "display.ts",
    find: "  for (const source of space.closure({ layer: lens, path })) {\n    const [sourceLayer, sourcePath] = source;\n    const node = space.raw({ layer: sourceLayer, path: sourcePath });\n    if (!isDictionary(node) || !(\"display\" in node)) continue;\n    const display = node[\"display\"];",
    replace: "  for (const source of [...space.closure({ layer: lens, path })].reverse()) {\n    const [sourceLayer, sourcePath] = source;\n    const node = space.raw({ layer: sourceLayer, path: sourcePath });\n    if (!isDictionary(node) || !(\"display\" in node)) continue;\n    const display = node[\"display\"];",
  },
  // display.ts: the fallback's specificity inverts - the LESS specific
  // unguarded entry wins.
  {
    id: "DV8-specificity-inverted",
    obligation: "D4",
    file: "display.ts",
    find: "      coversAddresses({ space, covering: match.hit, covered: best.hit }) &&",
    replace: "      coversAddresses({ space, covering: best.hit, covered: match.hit }) &&",
  },
  // display.ts: the fallback forgets its first unguarded match.
  {
    id: "DV9-fallback-first-dropped",
    obligation: "D3",
    file: "display.ts",
    find: "    if (best === null) {\n      best = { glyphs: match.glyphs, hit: match.hit };\n      continue;\n    }",
    replace: "    if (best === null) {\n      continue;\n    }",
  },
  // display.ts: an unknown shape becomes a glyph.
  {
    id: "DV10-unknown-admitted",
    obligation: "D5",
    file: "display.ts",
    find: "  if (typeof shape !== \"string\" || !GLYPH_SHAPES.includes(shape)) return null;",
    replace: "  if (typeof shape !== \"string\") return null;",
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
const kitChecks = makeKit();
const kitValidation = makeKit();
const kitDisplay = makeKit();
let corpusSkipped = false;
let censusLine = "census: SKIPPED";
let theoremsLine = "theorems: SKIPPED";
let checksLine = "checks: SKIPPED";
let validationLine = "validation: SKIPPED";
let displayLine = "display: SKIPPED";

if (!fs.existsSync(corpusDirectory)) {
  corpusSkipped = true;
  console.log("corpus: SKIPPED - no corpus directory at " + corpusDirectory);
  console.log("  (the corpus of item 10 is merged: a skipped corpus pass is a regression)");
} else {
  const { trees, replaced } = assembleCorpus(corpusDirectory);
  const files = corpusLayerFiles(corpusDirectory).length;
  kitCorpus.equal({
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
      const permutedSpace = makeSpace({ trees: permutedTrees });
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

  // The checks pass (item 15, corpus form): the registry of the
  // corpus covers the nine algorithms (the seam lint answers for
  // both sides), the algorithmic strate judges every layer clean,
  // and the declarative strate - the couples of the corpus -
  // agrees: zero judgments over every label-carrying layer.
  {
    kitChecks.equal({
      name: "checks: the registry of the corpus carries the nine contracts",
      actual: Object.keys(registryContractsOf({ space })).sort(),
      expected: [
        "arbre",
        "cardinality",
        "containers",
        "dag",
        "k-partite",
        "nonempty",
        "oriented",
        "simple",
        "sperner",
      ],
    });
    const divergences = registryAuditOf({ space });
    kitChecks.equal({
      name: "checks: the seam lint answers for both sides (no divergence)",
      actual: divergences,
      expected: [],
    });
    let errors = 0;
    let judgments = 0;
    let carrying = 0;
    for (const name of Object.keys(trees)) {
      const layer = asLayerName(name);
      errors += runChecks({ space, layer }).length;
      if (carriedLabelsOf({ space, layer }).size > 0) {
        carrying++;
        judgments += runChecksFirstOrder({ space, layer }).length;
      }
    }
    kitChecks.equal({
      name: "checks: the algorithmic strate judges the whole corpus clean",
      actual: errors,
      expected: 0,
    });
    kitChecks.equal({
      name: "checks: the declarative strate judges the label-carrying layers clean",
      actual: judgments,
      expected: 0,
    });
    checksLine =
      "checks: " + Object.keys(trees).length + " layers, " + errors + " algorithmic errors, " +
      carrying + " label-carrying layers, " + judgments + " declarative judgments, " + divergences.length + " seam divergences";
  }

  // The validation pass (item 15, corpus form): the corpus validates
  // clean - no verdict of any kind - and its embedded tests replay
  // without betrayal.
  {
    const outcome = validateSpace({ space, layerNames: Object.keys(trees).map(asLayerName) });
    kitValidation.equal({
      name: "validation: the corpus validates clean (no verdict of any kind)",
      actual: outcome.verdicts,
      expected: [],
    });
    kitValidation.isTrue({
      name: "validation: the corpus replays its embedded tests without betrayal",
      ok: outcome.statistics.betrayed === 0 && outcome.statistics.tests > 0,
      detail: JSON.stringify(outcome.statistics),
    });
    kitValidation.equal({
      name: "validation: no slot of the corpus stays vacant",
      actual: outcome.statistics.vacant,
      expected: 0,
    });
    validationLine =
      "validation: " + outcome.statistics.layers + " layers, " + outcome.statistics.labels + " labels posed, " +
      outcome.verdicts.length + " verdicts, " + outcome.statistics.tests + " embedded tests, " +
      outcome.statistics.betrayed + " betrayed, " + outcome.statistics.couples + " couples readable";
  }

  // The display pass (item 16, corpus form): the five lenses of the
  // corpus pose their drawing entries (the guarded multi-glyph rings
  // of the automaton lens included), the partial override of the
  // logic gates inherits its circle (#287, the corpus witness), and
  // the dinner dresses every member through its type entry - the
  // specificity decides, never the generic circle, and the same
  // place under the generic lens answers the circle.
  {
    const lenses = ["graph-display", "kahn-display", "petrinet-display", "logic-circuit-display", "automaton-display"];
    const lensSummaries = lenses.map((lens) => {
      const entries = drawingEntriesOf({ space, lens: asLayerName(lens) });
      return {
        lens,
        entries: entries.length,
        guarded: entries.filter((entry) => entry.guard !== null).length,
        multiGlyph: entries.filter((entry) => entry.glyphs.length > 1).length,
      };
    });
    kitDisplay.equal({
      name: "display: the five lenses pose their measured entries (guarded and multi-glyph counted)",
      actual: lensSummaries,
      expected: [
        { lens: "graph-display", entries: 2, guarded: 0, multiGlyph: 0 },
        { lens: "kahn-display", entries: 14, guarded: 0, multiGlyph: 0 },
        { lens: "petrinet-display", entries: 16, guarded: 0, multiGlyph: 0 },
        { lens: "logic-circuit-display", entries: 16, guarded: 0, multiGlyph: 0 },
        { lens: "automaton-display", entries: 5, guarded: 1, multiGlyph: 1 },
      ],
    });
    kitDisplay.equal({
      name: "display: the automaton lens's guarded entry carries its two rings and the presence guard",
      actual: (() => {
        const guarded = drawingEntriesOf({ space, lens: asLayerName("automaton-display") }).find(
          (entry) => entry.guard !== null,
        );
        return guarded === undefined ? null : entryPlain(guarded);
      })(),
      expected: {
        path: ["specification", "state_type"],
        glyphs: [
          { fill: "#ffffff", stroke: "#455555", shape: "circle" },
          { stroke: "#455555", shape: "circle", r: 11 },
        ],
        guard: { kind: "presence", path: ["accepting"] },
        types: [
          ["omega-automaton", ["specification", "state_type"]],
          ["automaton-scheme", ["specification", "state_type"]],
        ],
      },
    });
    kitDisplay.equal({
      name: "display: the place template merges the lens's fields over the inherited one",
      actual: displayTemplateOf({ space, lens: asLayerName("petrinet-display"), path: asLayerPath(["specification", "place_type"]) }),
      expected: [{ fill: "#ffffff", stroke: "#455555", label: "identifier", shape: "ellipse" }],
    });
    kitDisplay.equal({
      name: "display: the transition template merges the same way",
      actual: displayTemplateOf({ space, lens: asLayerName("petrinet-display"), path: asLayerPath(["specification", "transition_type"]) }),
      expected: [{ fill: "#455555", stroke: "#455555", label: "identifier", shape: "rectangle" }],
    });
    kitDisplay.equal({
      name: "display: the inherited vertex template reads through the lens (#287's parent side)",
      actual: displayTemplateOf({ space, lens: asLayerName("petrinet-display"), path: asLayerPath(["specification", "vertex_type"]) }),
      expected: [{ fill: "#ffffff", stroke: "#455555", shape: "circle" }],
    });
    kitDisplay.equal({
      name: "display: the gate's partial override inherits the circle (#287, corpus witness)",
      actual: displayTemplateOf({ space, lens: asLayerName("logic-circuit-display"), path: asLayerPath(["specification", "gate_type"]) }),
      expected: [{ fill: "#ffffff", stroke: "#455555", label: "kind", shape: "circle" }],
    });
    const dinnerDressing = dressingCountOf({
      space,
      lens: asLayerName("petrinet-display"),
      model: asLayerName("pn-philosophers-5"),
      container: "vertices",
    });
    kitDisplay.equal({
      name: "display: the dinner dresses its 25 vertices, none by a guard",
      actual: dinnerDressing,
      expected: { total: 25, dressed: 25, guarded: 0 },
    });
    kitDisplay.equal({
      name: "display: the places and transitions audits agree with the alias",
      actual: [
        dressingCountOf({ space, lens: asLayerName("petrinet-display"), model: asLayerName("pn-philosophers-5"), container: "places" }),
        dressingCountOf({ space, lens: asLayerName("petrinet-display"), model: asLayerName("pn-philosophers-5"), container: "transitions" }),
      ],
      expected: [
        { total: 15, dressed: 15, guarded: 0 },
        { total: 10, dressed: 10, guarded: 0 },
      ],
    });
    kitDisplay.equal({
      name: "display: a place of the dinner wears the ellipse, its type's entry the winner",
      actual: drawnPlain(
        drawnGlyphsOf({ space, lens: asLayerName("petrinet-display"), layer: asLayerName("pn-philosophers-5"), path: asLayerPath(["places", "philo1.think1"]) }),
      ),
      expected: {
        glyphs: [{ fill: "#ffffff", stroke: "#455555", label: "identifier", shape: "ellipse" }],
        guarded: false,
        hit: [["petrinet-scheme", ["specification", "place_type"]]],
      },
    });
    kitDisplay.equal({
      name: "display: the same place under the generic lens wears the circle",
      actual: drawnPlain(
        drawnGlyphsOf({ space, lens: asLayerName("graph-display"), layer: asLayerName("pn-philosophers-5"), path: asLayerPath(["places", "philo1.think1"]) }),
      ),
      expected: {
        glyphs: [{ fill: "#ffffff", stroke: "#455555", shape: "circle" }],
        guarded: false,
        hit: [["multihypergraph", ["specification", "vertex_type"]]],
      },
    });
    kitDisplay.equal({
      name: "display: a transition wears the rectangle through its type entry, not the generic circle",
      actual: drawnPlain(
        drawnGlyphsOf({ space, lens: asLayerName("petrinet-display"), layer: asLayerName("pn-philosophers-5"), path: asLayerPath(["transitions", "philo1.take1"]) }),
      ),
      expected: {
        glyphs: [{ fill: "#455555", stroke: "#455555", label: "identifier", shape: "rectangle" }],
        guarded: false,
        hit: [["petrinet-scheme", ["specification", "transition_type"]]],
      },
    });
    displayLine =
      "display: " + lenses.length + " lenses, " +
      lensSummaries.reduce((total, summary) => total + summary.entries, 0) + " drawing entries (" +
      lensSummaries.reduce((total, summary) => total + summary.guarded, 0) + " guarded, " +
      lensSummaries.reduce((total, summary) => total + summary.multiGlyph, 0) + " multi-glyph), the dinner dresses " +
      (dinnerDressing === null ? "no" : dinnerDressing.dressed + " of " + dinnerDressing.total) + " vertices, " +
      (dinnerDressing === null ? "0" : dinnerDressing.guarded) + " guarded";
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
      const tutorial = assembleCorpus(tutorialDirectory).trees;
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
      const fullSpace = makeSpace({ trees: tutorial });
      const fullAddresses = addressesOf(tutorial);
      const dumpOf = (subset: Record<string, RawTree>): string =>
        serializeDump(addressesOf(subset).map((address) => dumpAddress({ space: makeSpace({ trees: subset }), address })));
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
        const grownSpace = makeSpace({ trees: grownTrees });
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

const passed =
  kitObligations.passed + kitCorpus.passed + kitTheorems.passed + kitChecks.passed +
  kitValidation.passed + kitDisplay.passed + kitMutations.passed;
const failed =
  kitObligations.failed + kitCorpus.failed + kitTheorems.failed + kitChecks.failed +
  kitValidation.failed + kitDisplay.failed + kitMutations.failed;
const failures = [
  ...kitObligations.failures,
  ...kitCorpus.failures,
  ...kitTheorems.failures,
  ...kitChecks.failures,
  ...kitValidation.failures,
  ...kitDisplay.failures,
  ...kitMutations.failures,
];
if (censusLine !== "census: SKIPPED") console.log(censusLine);
if (theoremsLine !== "theorems: SKIPPED") console.log(theoremsLine);
if (checksLine !== "checks: SKIPPED") console.log(checksLine);
if (validationLine !== "validation: SKIPPED") console.log(validationLine);
if (displayLine !== "display: SKIPPED") console.log(displayLine);
if (failures.length > 0) {
  console.log("failures:");
  for (const failure of failures) console.log("  - " + failure.replace(/\n {2}/g, "\n    "));
}
console.log("passed: " + passed + ", failed: " + failed);
if (failed > 0 || corpusSkipped) process.exitCode = 1;