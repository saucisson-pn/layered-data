// The display rules (rebuild plan item 16; original issues #67 to
// #71). A lens layer poses drawing entries - a display template at a
// path of the lens, an optional guard beside it - and a model's node
// is dressed by the entries whose types sit in its closure. The
// choice is measured law, not rendering taste:
//
//   - the first winning GUARD takes the node (the entries walk the
//     closure child-first, so a lens child's entry precedes its
//     parent's - the same order the readings obey);
//   - when no guard holds, the fallback is the most specific of the
//     UNGUARDED entries - specificity measured by closure coverage,
//     strictly: on a tie the first (the child's) stays, and the
//     winner is invariant under the entry order everywhere
//     specificity decides;
//   - the kernel stays total: a guard citing an absent key retains
//     nothing, a comparison on non-numbers is false, an unknown
//     shape is not a glyph - never a crash, never a silent dress.
//
// Everything here is a pure observation of the space: nothing is
// written, no verdict changes. The glyph vocabulary is the measured
// corpus one (the five shapes the lenses pose, plus the `path` genre
// of item 48's parametric vocabulary, and their fields);
// display functions stay DATA - the compiled `__fn` dictionary is
// kept as a typed value, resolved by the renderers, never here.

import { type LayerName, type LayerPath, asPathSegment } from "./identifiers.ts";
import { type Address, type RawTree, type RawValue, AddressView, addressesEqual, isDictionary } from "./addresses.ts";
import type { Space } from "./space.ts";

// ---- the display function, kept as data --------------------------------

/** One display function as the compiler emits it: the `__fn`
 * dictionary - the one code slot of the language, legal only inside
 * a display block. The kernel carries it, never runs it: the
 * renderers resolve it per drawn node. */
export interface DisplayFunction {
  readonly params: readonly string[];
  readonly code: string;
}

/** Narrow a raw value to a display function: the `__fn` dictionary
 * with its parameter list and its code line. Anything else is not a
 * function - the glyph field then falls back to its plain reading. */
export function asDisplayFunction(value: unknown): DisplayFunction | null {
  if (!isDictionary(value)) return null;
  const inner = value["__fn"];
  if (!isDictionary(inner)) return null;
  const rawParams = inner["params"];
  const code = inner["code"];
  if (!Array.isArray(rawParams)) return null;
  const params: string[] = [];
  for (const param of rawParams) {
    if (typeof param !== "string") return null;
    params.push(param);
  }
  if (typeof code !== "string") return null;
  return { params, code };
}

// ---- the glyph vocabulary ----------------------------------------------

/** The glyph shapes the lenses of the corpus pose - the closed set a
 * template may name. The `path` genre is the parametric vocabulary of
 * item 48 (original #284): a glyph whose geometry is written as path
 * data, the way the conventional IEEE gate shapes pose themselves.
 * Anything else is not a glyph. */
const GLYPH_SHAPES: readonly string[] = ["circle", "ellipse", "rectangle", "box", "line", "path"];

/** The fields every glyph may carry. A field is a plain value or a
 * display function kept as data; the renderers resolve the functions
 * per drawn node, the geometry never sees them unresolved. */
interface GlyphCommon {
  readonly fill?: string | DisplayFunction;
  readonly stroke?: string | DisplayFunction;
  readonly label?: string | DisplayFunction;
}

/** One glyph of the closed drawing vocabulary, discriminated by
 * `shape` - never `any` (original issue #68): every member states its
 * own fields, and the narrowing reads exactly them. The line carries
 * its `curve` - the perpendicular bulge of the quadratic bend, zero
 * straight, signed by side (item 48's curve rendering); the path
 * carries its `d` - the path data, the parametric genre's own
 * geometry. */
export type Glyph =
  | (GlyphCommon & { readonly shape: "circle"; readonly r?: number | DisplayFunction })
  | (GlyphCommon & { readonly shape: "ellipse" })
  | (GlyphCommon & { readonly shape: "rectangle" })
  | (GlyphCommon & { readonly shape: "box" })
  | (GlyphCommon & { readonly shape: "line"; readonly arrow?: string | DisplayFunction; readonly ports?: number | DisplayFunction; readonly curve?: number | DisplayFunction })
  | (GlyphCommon & { readonly shape: "path"; readonly d?: string | DisplayFunction });

const isString = (value: unknown): value is string => typeof value === "string";
const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** Narrow one glyph field: a display function kept as data, or a
 * plain value of the expected kind. Anything else is dropped - a
 * mistyped field never breaks the dressing. */
const fieldOf = <T>({
  value,
  isPlain,
}: {
  value: unknown;
  isPlain: (candidate: unknown) => candidate is T;
}): T | DisplayFunction | undefined => {
  const displayFunction = asDisplayFunction(value);
  if (displayFunction !== null) return displayFunction;
  return isPlain(value) ? value : undefined;
};

/** The common fields of a raw glyph: fill, stroke, label - each a
 * plain string or a display function kept as data; a mistyped field
 * is dropped. Built mutable, then spread into the glyph: a glyph's
 * members are read-only data. */
function commonFieldsOf(value: Record<string, RawValue>): {
  fill?: string | DisplayFunction;
  stroke?: string | DisplayFunction;
  label?: string | DisplayFunction;
} {
  const common: {
    fill?: string | DisplayFunction;
    stroke?: string | DisplayFunction;
    label?: string | DisplayFunction;
  } = {};
  const fill = fieldOf({ value: value["fill"], isPlain: isString });
  const stroke = fieldOf({ value: value["stroke"], isPlain: isString });
  const label = fieldOf({ value: value["label"], isPlain: isString });
  if (fill !== undefined) common.fill = fill;
  if (stroke !== undefined) common.stroke = stroke;
  if (label !== undefined) common.label = label;
  return common;
}

/** Build the glyph of one admitted shape from the raw dictionary and
 * its common fields - the circle carries its radius, the line its
 * arrow, ports and curve, the path its data. */
function glyphOfShape({
  shape,
  value,
  common,
}: {
  shape: string;
  value: Record<string, RawValue>;
  common: GlyphCommon;
}): Glyph {
  if (shape === "circle") {
    const radius = fieldOf({ value: value["r"], isPlain: isNumber });
    return radius === undefined ? { ...common, shape } : { ...common, shape, r: radius };
  }
  if (shape === "ellipse") return { ...common, shape };
  if (shape === "rectangle") return { ...common, shape };
  if (shape === "box") return { ...common, shape };
  if (shape === "path") {
    const data = fieldOf({ value: value["d"], isPlain: isString });
    return data === undefined ? { ...common, shape } : { ...common, shape, d: data };
  }
  const arrow = fieldOf({ value: value["arrow"], isPlain: isString });
  const ports = fieldOf({ value: value["ports"], isPlain: isNumber });
  const curve = fieldOf({ value: value["curve"], isPlain: isNumber });
  return {
    ...common,
    shape: "line",
    ...(arrow === undefined ? {} : { arrow }),
    ...(ports === undefined ? {} : { ports }),
    ...(curve === undefined ? {} : { curve }),
  };
}

/** Narrow a raw display template to one glyph: a dictionary whose
 * `shape` names a member of the closed vocabulary. An unknown shape,
 * a non-dictionary, a list - none of these is a glyph (null, the
 * entry or the glyph is then skipped, never a crash). */
export function asGlyph(value: unknown): Glyph | null {
  if (!isDictionary(value)) return null;
  const shape = value["shape"];
  if (typeof shape !== "string" || !GLYPH_SHAPES.includes(shape)) return null;
  return glyphOfShape({ shape, value, common: commonFieldsOf(value) });
}

/** Narrow a raw display to its ordered list of glyphs. A multi-glyph
 * template poses a `glyphs` sub-block whose members are the overlaid
 * glyphs in the written order (the insertion order the compiler
 * preserves); a single-glyph template is the display dictionary
 * itself; a raw array - the kernel-level form - is read item by
 * item. Invalid glyphs are dropped along the way, never a crash. */
export function glyphListOf(display: unknown): Glyph[] {
  if (isDictionary(display)) {
    const glyphsBlock = display["glyphs"];
    if (isDictionary(glyphsBlock)) {
      const glyphs: Glyph[] = [];
      for (const key of Object.keys(glyphsBlock)) {
        const glyph = asGlyph(glyphsBlock[key]);
        if (glyph !== null) glyphs.push(glyph);
      }
      return glyphs;
    }
    const glyph = asGlyph(display);
    return glyph === null ? [] : [glyph];
  }
  if (Array.isArray(display)) {
    const glyphs: Glyph[] = [];
    for (const item of display) {
      const glyph = asGlyph(item);
      if (glyph !== null) glyphs.push(glyph);
    }
    return glyphs;
  }
  return [];
}

// ---- the guards ---------------------------------------------------------

/** A display guard, narrowed from its compiled form: the presence of
 * a key path on the dressed node (`when mark`), membership in a
 * closed set (`when mark in [1, 2]`), or a comparison (`when
 * (mark > 0)` - the ordering operators demand numbers, `=` and `!=`
 * work on any value). */
export type DisplayGuard =
  | { readonly kind: "presence"; readonly path: LayerPath }
  | { readonly kind: "member"; readonly path: LayerPath; readonly values: readonly unknown[] }
  | {
      readonly kind: "compare";
      readonly path: LayerPath;
      readonly operator: ComparisonOperator;
      readonly value: unknown;
    };

/** The comparison operators a `compare` guard may carry. */
type ComparisonOperator = ">" | "<" | ">=" | "<=" | "=" | "!=";

const COMPARISON_OPERATORS: readonly ComparisonOperator[] = [">", "<", ">=", "<=", "=", "!="];

/** Narrow a raw value to a comparison operator. */
const isComparisonOperator = (value: unknown): value is ComparisonOperator =>
  typeof value === "string" && (COMPARISON_OPERATORS as readonly string[]).includes(value);

/** Narrow a raw `__when:display` value to a guard. Anything else is
 * no guard - the entry is then the unguarded default. */
export function asDisplayGuard(value: unknown): DisplayGuard | null {
  if (!isDictionary(value)) return null;
  const kind = value["kind"];
  const rawPath = value["path"];
  if (!Array.isArray(rawPath)) return null;
  const path: LayerPath = [];
  for (const segment of rawPath) {
    if (typeof segment !== "string") return null;
    path.push(asPathSegment(segment));
  }
  if (kind === "presence") return { kind, path };
  if (kind === "member") {
    const rawValues = value["values"];
    if (!Array.isArray(rawValues)) return null;
    return { kind, path, values: [...rawValues] };
  }
  if (kind === "compare") {
    const operator = value["operator"];
    if (!isComparisonOperator(operator)) return null;
    return { kind, path, operator, value: value["value"] ?? null };
  }
  return null;
}

/** The unknown shapes a display template names - the ones outside the
 * closed vocabulary the kernel drops. The kernel stays total (a
 * dropped glyph is never a crash); the VIEW CHAIN states the drops as
 * its own verdicts (item 51): this helper reads the same narrowing
 * the dressing reads, so the verdict and the drop can never diverge.
 * A template may name several; the verdict chain says each one. */
export function unknownShapesOf(display: unknown): readonly string[] {
  const templates: unknown[] = [];
  if (isDictionary(display)) {
    const glyphsBlock = display["glyphs"];
    if (isDictionary(glyphsBlock)) {
      for (const key of Object.keys(glyphsBlock)) {
        templates.push(glyphsBlock[key]);
      }
    } else {
      templates.push(display);
    }
  } else if (Array.isArray(display)) {
    templates.push(...display);
  }
  const unknown: string[] = [];
  for (const template of templates) {
    if (!isDictionary(template)) {
      continue;
    }
    const shape = template["shape"];
    if (typeof shape === "string" && asGlyph(template) === null) {
      unknown.push(shape);
    }
  }
  return unknown;
}

// ---- the template of one path --------------------------------------------

/** The display template of one lens path, read through the closure:
 * the answer to "what does this path's entry look like, once
 * inherited". A `glyphs` block (or a raw array) is taken WHOLE at its
 * nearest defining source - a child block replaces the parent's,
 * never merges with it; a single-glyph template merges FIELD BY
 * FIELD along the closure, the child winning each field: a partial
 * override (`override fill = ...` alone) inherits the parent's shape
 * instead of producing an empty glyph. Null when no source carries a
 * display. */
export function displayTemplateOf({ space, lens, path }: { space: Space; lens: LayerName; path: LayerPath }): Glyph[] | null {
  let merged: RawTree | null = null;
  for (const [sourceLayer, sourcePath] of space.closure({ layer: lens, path })) {
    const node = space.raw({ layer: sourceLayer, path: sourcePath });
    if (!isDictionary(node) || !("display" in node)) continue;
    const display = node["display"];
    if (display === null) continue;
    if (Array.isArray(display)) return glyphListOf(display);
    if (isDictionary(display) && isDictionary(display["glyphs"])) return glyphListOf(display);
    if (isDictionary(display)) merged = { ...display, ...(merged ?? {}) };
  }
  return merged === null ? null : glyphListOf(merged);
}

// ---- the drawing entries of a lens ----------------------------------------

/** One drawing entry of a lens: the lens path it sits at, its glyph
 * list as written at its defining source (the dressing reads the
 * sources' own templates - the merge is the template read above,
 * an observation of its own), its optional guard, and the types it
 * dresses. */
export interface DrawingEntry {
  readonly path: LayerPath;
  readonly glyphs: Glyph[];
  readonly guard: DisplayGuard | null;
  readonly types: Address[];
}

/** The candidate paths of a lens: the first-level keys, then the
 * specification members - the order the dressing walks. */
function candidatePathsOf({ space, lens }: { space: Space; lens: LayerName }): LayerPath[] {
  const paths: LayerPath[] = [];
  for (const key of space.keys({ layer: lens, path: [] })) paths.push([asPathSegment(key)]);
  for (const key of space.keys({ layer: lens, path: [asPathSegment("specification")] })) {
    paths.push([asPathSegment("specification"), asPathSegment(key)]);
  }
  return paths;
}

/** The types one candidate path dresses: the closure sources with the
 * same final segment - never the lens's own node, never a layer root,
 * never a node carrying a display of its own (those pose templates,
 * they do not wear them). */
function typesAtPathOf({ space, lens, path }: { space: Space; lens: LayerName; path: LayerPath }): Address[] {
  const types: Address[] = [];
  for (const source of space.closure({ layer: lens, path })) {
    const [sourceLayer, sourcePath] = source;
    if (sourcePath.length === 0) continue;
    if (sourceLayer === lens && sourcePath.join("/") === path.join("/")) continue;
    if ((sourcePath[sourcePath.length - 1] ?? "") !== (path[path.length - 1] ?? "")) continue;
    const node = space.raw({ layer: sourceLayer, path: sourcePath });
    if (!isDictionary(node) || "display" in node) continue;
    if (!types.some((existing) => addressesEqual({ first: existing, second: source }))) types.push(source);
  }
  return types;
}

/** The entries one candidate path carries: the closure sources with a
 * display, child-first - a lens child's entries precede its parent's
 * (the same law the readings obey). A source whose display narrows
 * to no glyph contributes nothing. */
function entriesAtPathOf({
  space,
  lens,
  path,
  types,
}: {
  space: Space;
  lens: LayerName;
  path: LayerPath;
  types: Address[];
}): DrawingEntry[] {
  const entries: DrawingEntry[] = [];
  for (const source of space.closure({ layer: lens, path })) {
    const [sourceLayer, sourcePath] = source;
    const node = space.raw({ layer: sourceLayer, path: sourcePath });
    if (!isDictionary(node) || !("display" in node)) continue;
    const display = node["display"];
    if (display === null) continue;
    const glyphs = glyphListOf(display);
    if (glyphs.length === 0) continue;
    entries.push({ path, glyphs, guard: asDisplayGuard(node["__when:display"] ?? null), types });
  }
  return entries;
}

/** The drawing entries of a lens, in the order the dressing walks:
 * the candidate paths in the lens's key order (the first level, then
 * the specification members), and, per path, the closure sources
 * carrying a display - child-first, so a lens child's entries
 * precede its parent's (the same law the readings obey). The types
 * are the closure sources with the same final segment: never the
 * lens's own node, never a layer root, never a node carrying a
 * display of its own (those pose templates, they do not wear them).
 * A source whose display narrows to no glyph contributes nothing. */
export function drawingEntriesOf({ space, lens }: { space: Space; lens: LayerName }): DrawingEntry[] {
  const entries: DrawingEntry[] = [];
  for (const path of candidatePathsOf({ space, lens })) {
    const types = typesAtPathOf({ space, lens, path });
    entries.push(...entriesAtPathOf({ space, lens, path, types }));
  }
  return entries;
}

// ---- the guard evaluation ------------------------------------------------

/** Read one key path on a node: the last segment reads at the node,
 * the earlier ones descend through the address views the read
 * returns. A missing segment, a non-address intermediate, a broken
 * reference - the path is absent. */
function readGuardPath({ space, layer, path, segments }: { space: Space; layer: LayerName; path: LayerPath; segments: readonly string[] }): { found: boolean; value: unknown } {
  let currentLayer = layer;
  let currentPath = path;
  for (const [index, segment] of segments.entries()) {
    const value = space.read({ layer: currentLayer, path: currentPath, key: segment });
    if (index === segments.length - 1) return { found: value !== null, value };
    if (!(value instanceof AddressView)) return { found: false, value: null };
    currentLayer = value.layer;
    currentPath = value.path;
  }
  return { found: false, value: null };
}

/** Does the guard hold on the dressed node? Presence of the key path,
 * membership in the closed set, or the comparison - the ordering
 * operators demand numbers on both sides, `=` and `!=` work on any
 * value. A guard citing an absent key does not hold: the entry is
 * not retained, the kernel stays total. */
export function guardHolds({ space, layer, path, guard }: { space: Space; layer: LayerName; path: LayerPath; guard: DisplayGuard }): boolean {
  const read = readGuardPath({ space, layer, path, segments: guard.path });
  if (!read.found) return false;
  if (guard.kind === "presence") return true;
  if (guard.kind === "member") return guard.values.some((expected) => expected === read.value);
  const left = read.value;
  const right = guard.value;
  if (guard.operator === "=") return left === right;
  if (guard.operator === "!=") return left !== right;
  if (typeof left !== "number" || typeof right !== "number") return false;
  if (guard.operator === ">") return left > right;
  if (guard.operator === "<") return left < right;
  if (guard.operator === ">=") return left >= right;
  return left <= right;
}

// ---- the drawn node -------------------------------------------------------

/** The glyphs one node wears: the winning entry's list, the types the
 * entry matched on the node's chain, and whether the winner came from
 * a guarded entry (a data condition) or the unguarded fallback. */
export interface DrawnGlyphs {
  readonly glyphs: Glyph[];
  readonly hit: Address[];
  readonly guarded: boolean;
}

/** Does the first address list cover the second - does SOME covering
 * address's closure contain SOME covered address? (The existential
 * reading, as implemented: the fallback measures strict specificity
 * with this test in one direction only, not the chain order.) */
function coversAddresses({ space, covering, covered }: { space: Space; covering: readonly Address[]; covered: readonly Address[] }): boolean {
  for (const coveringAddress of covering) {
    const closure = space.closure({ layer: coveringAddress[0], path: coveringAddress[1] });
    for (const coveredAddress of covered) {
      if (closure.some((member) => addressesEqual({ first: member, second: coveredAddress }))) return true;
    }
  }
  return false;
}

/** The glyphs drawn for one node. The FIRST WINNING GUARD takes the
 * node - the entries walk in the dressing order, a lens child's
 * before its parent's; a guard that does not hold retains nothing.
 * When no guard holds, the fallback is the most specific of the
 * unguarded entries - strictly more specific wins (closure
 * coverage), on a tie the first stays: the choice is invariant
 * under the entry order everywhere specificity decides. Null when
 * nothing dresses the node. */
export function drawnGlyphsOf({ space, lens, layer, path }: { space: Space; lens: LayerName; layer: LayerName; path: LayerPath }): DrawnGlyphs | null {
  const chain = space.closure({ layer, path });
  const matches: { glyphs: Glyph[]; hit: Address[]; guard: DisplayGuard | null }[] = [];
  for (const entry of drawingEntriesOf({ space, lens })) {
    const hit = entry.types.filter((type) => chain.some((member) => addressesEqual({ first: member, second: type })));
    if (hit.length > 0) matches.push({ glyphs: entry.glyphs, hit, guard: entry.guard });
  }
  for (const match of matches) {
    if (match.guard !== null && guardHolds({ space, layer, path, guard: match.guard })) {
      return { glyphs: match.glyphs, hit: match.hit, guarded: true };
    }
  }
  let best: { glyphs: Glyph[]; hit: Address[] } | null = null;
  for (const match of matches) {
    if (match.guard !== null) continue;
    if (best === null) {
      best = { glyphs: match.glyphs, hit: match.hit };
      continue;
    }
    if (
      coversAddresses({ space, covering: match.hit, covered: best.hit }) &&
      !coversAddresses({ space, covering: best.hit, covered: match.hit })
    ) {
      best = { glyphs: match.glyphs, hit: match.hit };
    }
  }
  return best === null ? null : { glyphs: best.glyphs, hit: best.hit, guarded: false };
}

// ---- the applicability audit ----------------------------------------------

/** The dressing audit of a lens over one container of a model: how
 * many members the container counts, how many of them the lens
 * dresses, and how many of the dressed come from a guarded entry (a
 * data condition) rather than the unguarded fallback. The container
 * is named by the caller - the audit judges no vocabulary of its
 * own. Null when the model's root carries no such container view. */
export function dressingCountOf({
  space,
  lens,
  model,
  container,
}: {
  space: Space;
  lens: LayerName;
  model: LayerName;
  container: string;
}): { total: number; dressed: number; guarded: number } | null {
  const view = space.read({ layer: model, path: [], key: container });
  if (!(view instanceof AddressView)) return null;
  const memberKeys = space.keys({ layer: view.layer, path: view.path });
  let dressed = 0;
  let guarded = 0;
  for (const memberKey of memberKeys) {
    const drawn = drawnGlyphsOf({ space, lens, layer: view.layer, path: [...view.path, asPathSegment(memberKey)] });
    if (drawn !== null) {
      dressed++;
      if (drawn.guarded) guarded++;
    }
  }
  return { total: memberKeys.length, dressed, guarded };
}
