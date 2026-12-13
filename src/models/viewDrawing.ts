// The view drawing model (rebuild item 48, original #284): one view
// of the inventory, drawn as data - the nodes with their dressed
// glyphs, their positions and their DECLARED LABELS, the edges with
// their resolved ends and their CURVES. Everything is a pure
// observation of the space through the display kernel's own dressing
// (drawnGlyphsOf): the member that no entry dresses is simply not
// drawn (the legal degradation the corpus names), never an error.
// The positions resolve through the reader of item 49 (the cascade,
// the grid and the pole, the relative chains); the per-node sizes and
// orientation ride the same cascade - a node without a datum keeps
// its template's sizes, and a node without a position carries null,
// stated as what it is.
// The labels are the lens's own declarations: `label = "identifier"`
// names a FIELD of the dressed node, the renderer reads that field
// through the space - the label travels as data, resolved per node,
// never baked into the lens. A display-function label (the `__fn`
// form) is kept as data by the kernel; its resolution arrives with
// item 52.

import { AddressView } from "../domain/addresses.ts";
import type { Address } from "../domain/addresses.ts";
import { drawnGlyphsOf, unknownShapesOf } from "../domain/display.ts";
import type { DisplayFunction, Glyph } from "../domain/display.ts";
import { resolveDisplayFunction } from "../domain/displayFunctions.ts";
import type { DisplayBindings } from "../domain/displayFunctions.ts";
import { asPathSegment } from "../domain/identifiers.ts";
import type { Space } from "../domain/space.ts";
import { positionOf, sizeOf } from "./viewGeometry.ts";
import type { DrawingPoint, NodeSize } from "./viewGeometry.ts";
import { isViewLayer, viewBindingOf } from "./viewInventory.ts";

/** The root keys of a model that are structure, never containers of drawn members. */
const NON_CONTAINER_KEYS: ReadonlySet<string> = new Set(["refines", "note", "specification", "positions", "sizes", "tests"]);

/** One resolved position in the drawing's own plane (y grows down, the drawing sense). */
export interface DrawingPoint {
  readonly x: number;
  readonly y: number;
}

/** The quadratic control point of one curved edge (item 48's curve rendering):
 * the midpoint of the ends, displaced along the perpendicular by the
 * glyph's signed curve - zero straight, the sign the side. */
export function curveControlPoint(options: { readonly from: DrawingPoint; readonly to: DrawingPoint; readonly curve: number }): DrawingPoint {
  const midX = (options.from.x + options.to.x) / 2;
  const midY = (options.from.y + options.to.y) / 2;
  const dx = options.to.x - options.from.x;
  const dy = options.to.y - options.from.y;
  const length = Math.hypot(dx, dy);
  if (length === 0 || options.curve === 0) {
    return { x: midX, y: midY };
  }
  // The unit perpendicular of the end-to-end direction, drawing sense (y down).
  const nx = -dy / length;
  const ny = dx / length;
  return { x: midX + nx * options.curve, y: midY + ny * options.curve };
}

/** One drawn node: its container and key, its position (null when no
 * position resolves), its size datum (the scale and the orientation,
 * the cascade's defaults when none is posed), its dressed glyphs (the
 * node genres), and its resolved label (null when the lens declares
 * none or the declared field is absent). */
export interface DrawnNode {
  readonly container: string;
  readonly key: string;
  readonly address: Address;
  readonly position: DrawingPoint | null;
  readonly size: NodeSize;
  readonly glyphs: readonly Glyph[];
  readonly label: string | null;
}

/** One drawn edge: its container and key, its resolved ends' positions
 * (null when an end is not a drawn, positioned node), its curve, its
 * arrow style and its resolved label. */
export interface DrawnEdge {
  readonly container: string;
  readonly key: string;
  readonly from: DrawingPoint | null;
  readonly to: DrawingPoint | null;
  readonly curve: number;
  readonly arrow: string | null;
  readonly label: string | null;
}

/** One explicit verdict of the drawing (item 51, original #287,
 * finding #335): the chain is TOTAL - it never throws, and what the
 * kernel drops or the drawing cannot resolve is STATED as data, never
 * left as a silence and never leaked as a raw domain error into any
 * UI. The kinds:
 * - unbound-view: the view binds no model or no lens (the family
 *   viewpoint's own state - a view of the family, waiting for its
 *   model);
 * - unknown-shape: the lens's template names a shape outside the
 *   closed vocabulary - the kernel dropped it, the verdict says it;
 * - missing-position: a drawn node whose position resolves nowhere -
 *   it is drawn in the verdict's words, not on the canvas;
 * - dangling-edge: an edge whose end does not resolve to a drawn,
 *   positioned node - the end says which;
 * - label-unresolved: the lens declared a label field the node does
 *   not carry - the drawing says the field's name. */
export type ViewVerdict =
  | { readonly kind: "unbound-view"; readonly view: string; readonly model: string | null; readonly lens: string | null }
  | { readonly kind: "unknown-shape"; readonly lens: string; readonly path: readonly string[]; readonly shape: string }
  | { readonly kind: "missing-position"; readonly member: string }
  | { readonly kind: "dangling-edge"; readonly member: string; readonly end: "source" | "target" }
  | { readonly kind: "label-unresolved"; readonly member: string; readonly field: string }
  | { readonly kind: "function-refused"; readonly member: string; readonly field: string; readonly reason: "unresolved-param" | "syntax" | "division" | "not-textual" };

/** The drawing of one view: the bound model (null when the view binds
 * none), the bound lens (same), the nodes, the edges, and the explicit
 * verdicts of the walk - one walk, so the drawing and its verdicts
 * can never diverge. */
export interface ViewDrawing {
  readonly view: string;
  readonly model: string | null;
  readonly lens: string | null;
  readonly nodes: readonly DrawnNode[];
  readonly edges: readonly DrawnEdge[];
  readonly verdicts: readonly ViewVerdict[];
}

/** Fields of viewDrawingOf. */
export interface ViewDrawingOfOptions {
  readonly space: Space;
  readonly view: string;
}

/** The display functions resolved per drawn node (item 52,
 * ADR-0111): each glyph field kept as a `__fn` datum is evaluated
 * against the node's own fields, read through the space - the
 * numeric fields (r, curve, ports) take the number, the label
 * stringifies it, the textual fields (fill, stroke, d, arrow)
 * refuse (the grammar is numeric, ADR-0111). Every refusal is a
 * function-refused verdict with the field and the reason - never a
 * throw (the evaluator is total), never a silent default. The
 * returned glyphs carry PLAIN values: the canvas never sees a
 * function. */
function resolvedGlyphsOf(options: {
  readonly space: Space;
  readonly layer: string;
  readonly path: readonly string[];
  readonly member: string;
  readonly glyphs: readonly Glyph[];
  readonly verdicts: ViewVerdict[];
}): { readonly glyphs: readonly Glyph[]; readonly functionLabel: string | null } {
  // The label a RESOLVED function produced - kept apart from the
  // lens's plain-string declarations (those name fields, these are
  // already text), so the two paths never read each other's data.
  let functionLabel: string | null = null;
  const bindingsOf = (fn: DisplayFunction): DisplayBindings => {
    const bindings: Record<string, number> = {};
    for (const param of fn.params) {
      const value = options.space.read({ layer: options.layer, path: options.path, key: param });
      if (typeof value === "number" && Number.isFinite(value)) {
        bindings[param] = value;
      }
    }
    return bindings;
  };
  /** Evaluates one function, stating its refusal as a verdict. */
  const evaluate = (fn: DisplayFunction, field: string): number | null => {
    const resolution = resolveDisplayFunction({ params: fn.params, code: fn.code, bindings: bindingsOf(fn) });
    if ("refused" in resolution) {
      options.verdicts.push({ kind: "function-refused", member: options.member, field, reason: resolution.refused.kind });
      return null;
    }
    return resolution.value;
  };
  /** A textual field: a function is refused - the grammar is numeric. */
  const textual = (value: string | DisplayFunction | undefined, field: string): string | undefined => {
    if (value === undefined || typeof value === "string") {
      return value;
    }
    options.verdicts.push({ kind: "function-refused", member: options.member, field, reason: "not-textual" });
    return undefined;
  };
  /** The label: a resolved function stringifies into the text. */
  const labelField = (value: string | DisplayFunction | undefined): string | undefined => {
    if (value === undefined || typeof value === "string") {
      return value;
    }
    const resolved = evaluate(value, "label");
    if (resolved === null) {
      return undefined;
    }
    functionLabel = String(resolved);
    return functionLabel;
  };
  /** A numeric field: the function's number, a refusal undefined. */
  const numericField = (value: number | DisplayFunction | undefined, field: string): number | undefined => {
    if (value === undefined || typeof value === "number") {
      return value;
    }
    const resolved = evaluate(value, field);
    return resolved === null ? undefined : resolved;
  };
  const resolved: Glyph[] = options.glyphs.map((glyph): Glyph => {
    const common = {
      ...(glyph.fill === undefined ? {} : { fill: textual(glyph.fill, "fill") }),
      ...(glyph.stroke === undefined ? {} : { stroke: textual(glyph.stroke, "stroke") }),
      ...(glyph.label === undefined ? {} : { label: labelField(glyph.label) }),
    };
    if (glyph.shape === "circle") {
      const r = numericField(glyph.r, "r");
      return r === undefined ? { ...common, shape: "circle" } : { ...common, shape: "circle", r };
    }
    if (glyph.shape === "line") {
      const curve = numericField(glyph.curve, "curve");
      const ports = numericField(glyph.ports, "ports");
      const arrow = textual(glyph.arrow, "arrow");
      return {
        ...common,
        shape: "line",
        ...(arrow === undefined ? {} : { arrow }),
        ...(ports === undefined ? {} : { ports }),
        ...(curve === undefined ? {} : { curve }),
      };
    }
    if (glyph.shape === "path") {
      const d = textual(glyph.d, "d");
      return d === undefined ? { ...common, shape: "path" } : { ...common, shape: "path", d };
    }
    return { ...common, shape: glyph.shape };
  });
  return { glyphs: resolved, functionLabel };
}

/** Is this glyph the edge genre? */
function isLineGlyph(glyph: Glyph): boolean {
  return glyph.shape === "line";
}

/** The declared label of one dressed member: the resolved text (null
 * when the lens declares no label), and the field the lens declared
 * when it did NOT resolve (null when it did or none was declared) -
 * the drawing states the unresolved field as its own verdict, never
 * as a silence. */
interface DeclaredLabel {
  readonly text: string | null;
  readonly unresolvedField: string | null;
}

function declaredLabelOf(options: {
  readonly space: Space;
  readonly glyphs: readonly Glyph[];
  readonly layer: string;
  readonly path: readonly string[];
}): DeclaredLabel {
  for (const glyph of options.glyphs) {
    if (glyph.label === undefined || typeof glyph.label !== "string") {
      continue;
    }
    const value = options.space.read({ layer: options.layer, path: options.path, key: glyph.label });
    if (typeof value === "string") {
      return { text: value, unresolvedField: null };
    }
    if (typeof value === "number" && Number.isFinite(value)) {
      return { text: String(value), unresolvedField: null };
    }
    return { text: null, unresolvedField: glyph.label };
  }
  return { text: null, unresolvedField: null };
}

/** Reads one member's position through the full resolution (item 49):
 * the cascade (the viewpoint's decisions first, the model's next),
 * the grid and the pole, the relative chains - the reader the
 * positions scheme itself names. */
function memberPositionOf(options: {
  readonly space: Space;
  readonly sources: readonly string[];
  readonly key: string;
}): DrawingPoint | null {
  return positionOf({ space: options.space, sources: options.sources, key: options.key });
}

/**
 * Draws one view of the inventory: the bound model's members dressed
 * by the bound lens through the display kernel's own law, the nodes
 * positioned through the geometry reader's full resolution, the edges
 * resolved to their ends with their curves, the labels read through
 * the space as the lens declares them - and every drop, every
 * unresolved datum STATED as an explicit verdict (item 51): one
 * walk, so the drawing and its verdicts can never diverge, and no UI
 * ever sees a raw domain error (the chain is total, it never
 * throws). An unbound view (the family viewpoint) draws nothing and
 * says why: the unbound-view verdict is its whole answer. Null only
 * when the layer is not a view at all. A member no entry dresses is
 * the corpus's legal degradation: not drawn, never a verdict, never
 * an error.
 */
export function viewDrawingOf(options: ViewDrawingOfOptions): ViewDrawing | null {
  if (!isViewLayer({ space: options.space, layer: options.view })) {
    return null;
  }
  const binding = viewBindingOf({ space: options.space, layer: options.view });
  if (binding.model === null || binding.display === null) {
    return {
      view: options.view,
      model: binding.model,
      lens: binding.display,
      nodes: [],
      edges: [],
      verdicts: [{ kind: "unbound-view", view: options.view, model: binding.model, lens: binding.display }],
    };
  }
  const model = binding.model;
  const lens = binding.display;
  const verdicts: ViewVerdict[] = [];
  // The lens's own templates are audited for unknown shapes (item 51):
  // the kernel drops them, the verdict states them - the same
  // narrowing read twice, so the drop and the verdict cannot diverge.
  const audited = new Set<string>();
  for (const path of [asPathSegment("specification")].flatMap((spec) =>
    options.space.keys({ layer: lens, path: [] }).map((key) => [spec, asPathSegment(key)] as const).concat(options.space.keys({ layer: lens, path: [spec] }).map((key) => [spec, asPathSegment(key)] as const)),
  )) {
    for (const [sourceLayer, sourcePath] of options.space.closure({ layer: lens, path: [...path] })) {
      const node = options.space.raw({ layer: sourceLayer, path: sourcePath });
      if (node === null || !("display" in node)) {
        continue;
      }
      const dedupe = `${sourceLayer}/${sourcePath.join("/")}`;
      if (audited.has(dedupe)) {
        continue;
      }
      audited.add(dedupe);
      for (const shape of unknownShapesOf(node["display"])) {
        verdicts.push({ kind: "unknown-shape", lens, path: sourcePath, shape });
      }
    }
  }
  // Pass 1: every dressed member, its kind and its own data - the
  // positions land in one map before any edge resolves, so the
  // resolution never depends on the walk order.
  interface DressedMember {
    readonly container: string;
    readonly key: string;
    readonly layer: string;
    readonly path: readonly string[];
    readonly glyphs: readonly Glyph[];
    readonly line: Glyph | null;
    readonly position: DrawingPoint | null;
    readonly size: NodeSize;
    readonly label: string | null;
  }
  const members: DressedMember[] = [];
  const positions = new Map<string, DrawingPoint>();
  const seen = new Set<string>();
  const containerKeys = options.space.keys({ layer: model, path: [] }).filter((key) => !NON_CONTAINER_KEYS.has(key));
  for (const containerKey of containerKeys) {
    const container = options.space.read({ layer: model, path: [], key: containerKey });
    if (!(container instanceof AddressView)) {
      continue;
    }
    // The union containers (the corpus's own idiom - kahn's vertices
    // join the processes and the channels) re-list the members of the
    // containers they unite: a container whose closure carries
    // ANOTHER first-level container of the same model layer is a
    // union, and the drawing walks the primary containers only - the
    // same member drawn once, at the container that owns it.
    const containerClosure = options.space.closure({ layer: container.layer, path: container.path });
    const isUnion = containerClosure.some(
      ([closureLayer, closurePath]) => closureLayer === model && closurePath.length === 1 && closurePath[0] !== containerKey,
    );
    if (isUnion) {
      continue;
    }
    for (const memberKey of options.space.keys({ layer: container.layer, path: container.path })) {
      const memberPath = [...container.path, memberKey];
      // The union containers re-list the members of the containers
      // they unite (the corpus's own idiom - kahn's vertices join the
      // processes and the channels): one member is drawn ONCE, at
      // its first container in the model's key order.
      const memberKey_ = `${container.layer}/${memberPath.join("/")}`;
      if (seen.has(memberKey_)) {
        continue;
      }
      const drawn = drawnGlyphsOf({ space: options.space, lens, layer: container.layer, path: memberPath });
      if (drawn === null) {
        continue;
      }
      seen.add(memberKey_);
      // The lens's plain-string label declarations name FIELDS - they
      // are read on the raw glyphs (a resolved function's label is
      // already text, never a field name). Then the display functions
      // resolve per node (item 52): the canvas, the label and the
      // edge classification all see plain values, and the refusals
      // are stated as verdicts.
      const declared = declaredLabelOf({ space: options.space, glyphs: drawn.glyphs, layer: container.layer, path: memberPath });
      const resolution = resolvedGlyphsOf({ space: options.space, layer: container.layer, path: memberPath, member: memberKey, glyphs: drawn.glyphs, verdicts });
      const glyphs = resolution.glyphs;
      const line = glyphs.find(isLineGlyph) ?? null;
      const position = line === null ? memberPositionOf({ space: options.space, sources: [options.view, model], key: memberKey }) : null;
      if (line === null && position === null) {
        verdicts.push({ kind: "missing-position", member: memberKey });
      }
      if (position !== null) {
        positions.set(`${container.layer}/${memberPath.join("/")}`, position);
      }
      const label = resolution.functionLabel !== null ? resolution.functionLabel : declared.text;
      if (declared.unresolvedField !== null && resolution.functionLabel === null) {
        verdicts.push({ kind: "label-unresolved", member: memberKey, field: declared.unresolvedField });
      }
      members.push({
        container: containerKey,
        key: memberKey,
        layer: container.layer,
        path: memberPath,
        glyphs,
        line,
        position,
        size: sizeOf({ space: options.space, sources: [options.view, model], key: memberKey }),
        label,
      });
    }
  }
  // Pass 2: the drawing - the nodes as dressed, the edges resolved
  // against the complete position map.
  const nodes: DrawnNode[] = [];
  const edges: DrawnEdge[] = [];
  for (const member of members) {
    if (member.line === null) {
      nodes.push({
        container: member.container,
        key: member.key,
        address: [member.layer, member.path],
        position: member.position,
        size: member.size,
        glyphs: member.glyphs,
        label: member.label,
      });
      continue;
    }
    const curve = typeof member.line.curve === "number" ? member.line.curve : 0;
    const fromAddress = options.space.read({ layer: member.layer, path: member.path, key: "source" });
    const toAddress = options.space.read({ layer: member.layer, path: member.path, key: "target" });
    const from = fromAddress instanceof AddressView ? (positions.get(`${fromAddress.layer}/${fromAddress.path.join("/")}`) ?? null) : null;
    const to = toAddress instanceof AddressView ? (positions.get(`${toAddress.layer}/${toAddress.path.join("/")}`) ?? null) : null;
    if (from === null) {
      verdicts.push({ kind: "dangling-edge", member: member.key, end: "source" });
    }
    if (to === null) {
      verdicts.push({ kind: "dangling-edge", member: member.key, end: "target" });
    }
    edges.push({
      container: member.container,
      key: member.key,
      from,
      to,
      curve,
      arrow: typeof member.line.arrow === "string" ? member.line.arrow : null,
      label: member.label,
    });
  }
  return { view: options.view, model, lens, nodes, edges, verdicts };
}
