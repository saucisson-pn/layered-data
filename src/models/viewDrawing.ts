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
import { asLayerPath, asPathSegment } from "../domain/identifiers.ts";
import type { LayerName, LayerPath } from "../domain/identifiers.ts";
import type { Space } from "../domain/space.ts";
import { positionOf, sizeOf } from "./viewGeometry.ts";
import type { DrawingPoint, NodeSize } from "./viewGeometry.ts";
import { isViewLayer, viewBindingOf } from "./viewInventory.ts";

export type { DrawingPoint } from "./viewGeometry.ts";

/** The root keys of a model that are structure, never containers of drawn members. */
const NON_CONTAINER_KEYS: ReadonlySet<string> = new Set(["refines", "note", "specification", "positions", "sizes", "tests"]);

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
  | { readonly kind: "function-refused"; readonly member: string; readonly field: string; readonly reason: "unresolved-param" | "syntax" | "division" | "overflow" | "not-textual" };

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
  readonly view: LayerName;
}

/** The line glyph: the edge genre, carrying its curve and its arrow. */
type LineGlyph = Extract<Glyph, { readonly shape: "line" }>;

/** The display functions resolved per drawn node (item 52,
 * ADR-0112): each glyph field kept as a `__fn` datum is evaluated
 * against the node's own fields, read through the space - the
 * numeric fields (r, curve, ports) take the number, the label
 * stringifies it, the textual fields (fill, stroke, d, arrow)
 * refuse (the grammar is numeric, ADR-0112). Every refusal is a
 * function-refused verdict with the field and the reason - never a
 * throw (the evaluator is total), never a silent default. The
 * returned glyphs carry PLAIN values: the canvas never sees a
 * function. */
function resolvedGlyphsOf(options: {
  readonly space: Space;
  readonly layer: LayerName;
  readonly path: LayerPath;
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
  const evaluate = (evaluation: { readonly fn: DisplayFunction; readonly field: string }): number | null => {
    const resolution = resolveDisplayFunction({ params: evaluation.fn.params, code: evaluation.fn.code, bindings: bindingsOf(evaluation.fn) });
    if ("refused" in resolution) {
      options.verdicts.push({ kind: "function-refused", member: options.member, field: evaluation.field, reason: resolution.refused.kind });
      return null;
    }
    return resolution.value;
  };
  /** A textual field: a function is refused - the grammar is numeric. */
  const textual = (textualField: { readonly value: string | DisplayFunction | undefined; readonly field: string }): string | undefined => {
    if (textualField.value === undefined || typeof textualField.value === "string") {
      return textualField.value;
    }
    options.verdicts.push({ kind: "function-refused", member: options.member, field: textualField.field, reason: "not-textual" });
    return undefined;
  };
  /** The label: a resolved function stringifies into the text. */
  const labelField = (value: string | DisplayFunction | undefined): string | undefined => {
    if (value === undefined || typeof value === "string") {
      return value;
    }
    const resolved = evaluate({ fn: value, field: "label" });
    if (resolved === null) {
      return undefined;
    }
    functionLabel = String(resolved);
    return functionLabel;
  };
  /** A numeric field: the function's number, a refusal undefined. */
  const numericField = (numericReading: { readonly value: number | DisplayFunction | undefined; readonly field: string }): number | undefined => {
    if (numericReading.value === undefined || typeof numericReading.value === "number") {
      return numericReading.value;
    }
    const resolved = evaluate({ fn: numericReading.value, field: numericReading.field });
    return resolved === null ? undefined : resolved;
  };
  const resolved: Glyph[] = options.glyphs.map((glyph): Glyph => {
    // Locals first: the ternary narrows them, so the optional spreads
    // stay exact under exactOptionalPropertyTypes.
    const fill = textual({ value: glyph.fill, field: "fill" });
    const stroke = textual({ value: glyph.stroke, field: "stroke" });
    const label = labelField(glyph.label);
    const common = {
      ...(fill === undefined ? {} : { fill }),
      ...(stroke === undefined ? {} : { stroke }),
      ...(label === undefined ? {} : { label }),
    };
    if (glyph.shape === "circle") {
      const r = numericField({ value: glyph.r, field: "r" });
      return r === undefined ? { ...common, shape: "circle" as const } : { ...common, shape: "circle" as const, r };
    }
    if (glyph.shape === "line") {
      const curve = numericField({ value: glyph.curve, field: "curve" });
      const ports = numericField({ value: glyph.ports, field: "ports" });
      const arrow = textual({ value: glyph.arrow, field: "arrow" });
      return {
        ...common,
        shape: "line" as const,
        ...(arrow === undefined ? {} : { arrow }),
        ...(ports === undefined ? {} : { ports }),
        ...(curve === undefined ? {} : { curve }),
      };
    }
    if (glyph.shape === "path") {
      const d = textual({ value: glyph.d, field: "d" });
      return d === undefined ? { ...common, shape: "path" as const } : { ...common, shape: "path" as const, d };
    }
    return { ...common, shape: glyph.shape };
  });
  return { glyphs: resolved, functionLabel };
}

/** Is this glyph the edge genre? */
function isLineGlyph(glyph: Glyph): glyph is LineGlyph {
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
  readonly layer: LayerName;
  readonly path: LayerPath;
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
  readonly sources: readonly LayerName[];
  readonly key: string;
}): DrawingPoint | null {
  return positionOf({ space: options.space, sources: options.sources, key: options.key });
}

/** One member dressed by the lens, with its resolved data (pass 1 of
 * the drawing walk). */
interface DressedMember {
  readonly container: string;
  readonly key: string;
  readonly layer: LayerName;
  readonly path: LayerPath;
  readonly glyphs: readonly Glyph[];
  readonly line: LineGlyph | null;
  readonly position: DrawingPoint | null;
  readonly size: NodeSize;
  readonly label: string | null;
}

/** The reading of one dressed member: the member, and the verdicts
 * its own dressing stated. */
interface DressedMemberReading {
  readonly member: DressedMember;
  readonly verdicts: readonly ViewVerdict[];
}

/** The lens's own templates audited for unknown shapes (item 51): the
 * kernel drops them, the verdict states them - the same narrowing
 * read twice, so the drop and the verdict cannot diverge. */
function unknownShapeVerdictsOf(options: { readonly space: Space; readonly lens: LayerName }): ViewVerdict[] {
  const verdicts: ViewVerdict[] = [];
  const audited = new Set<string>();
  const specification = asPathSegment("specification");
  const paths = options.space
    .keys({ layer: options.lens, path: [] })
    .map((key) => [specification, asPathSegment(key)] as const)
    .concat(options.space.keys({ layer: options.lens, path: [specification] }).map((key) => [specification, asPathSegment(key)] as const));
  for (const path of paths) {
    for (const [sourceLayer, sourcePath] of options.space.closure({ layer: options.lens, path: [...path] })) {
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
        verdicts.push({ kind: "unknown-shape", lens: options.lens, path: sourcePath, shape });
      }
    }
  }
  return verdicts;
}

/** Dresses one member of one container: its glyphs, its kind, its
 * position and size through the geometry reader, its declared label -
 * and the verdicts its own data states (a missing position, an
 * unresolved label). Null when no entry dresses the member: the
 * corpus's legal degradation, not drawn and never a verdict. */
function dressedMemberOf(options: {
  readonly space: Space;
  readonly view: LayerName;
  readonly model: LayerName;
  readonly lens: LayerName;
  readonly containerKey: string;
  readonly container: AddressView;
  readonly memberKey: string;
  readonly memberPath: LayerPath;
}): DressedMemberReading | null {
  const drawn = drawnGlyphsOf({ space: options.space, lens: options.lens, layer: options.container.layer, path: options.memberPath });
  if (drawn === null) {
    return null;
  }
  const verdicts: ViewVerdict[] = [];
  // The lens's plain-string label declarations name FIELDS - they are
  // read on the raw glyphs (a resolved function's label is already
  // text, never a field name). Then the display functions resolve per
  // node (item 52, ADR-0112): the canvas, the label and the edge
  // classification all see plain values, and the refusals are stated
  // as verdicts.
  const declared = declaredLabelOf({ space: options.space, glyphs: drawn.glyphs, layer: options.container.layer, path: options.memberPath });
  const resolution = resolvedGlyphsOf({ space: options.space, layer: options.container.layer, path: options.memberPath, member: options.memberKey, glyphs: drawn.glyphs, verdicts });
  const glyphs = resolution.glyphs;
  const line = glyphs.find(isLineGlyph) ?? null;
  const position = line === null ? memberPositionOf({ space: options.space, sources: [options.view, options.model], key: options.memberKey }) : null;
  if (line === null && position === null) {
    verdicts.push({ kind: "missing-position", member: options.memberKey });
  }
  if (declared.unresolvedField !== null && resolution.functionLabel === null) {
    verdicts.push({ kind: "label-unresolved", member: options.memberKey, field: declared.unresolvedField });
  }
  return {
    member: {
      container: options.containerKey,
      key: options.memberKey,
      layer: options.container.layer,
      path: options.memberPath,
      glyphs,
      line,
      position,
      size: sizeOf({ space: options.space, sources: [options.view, options.model], key: options.memberKey }),
      label: resolution.functionLabel !== null ? resolution.functionLabel : declared.text,
    },
    verdicts,
  };
}

/** Pass 1 of the drawing walk: every dressed member of the bound
 * model, its kind and its own data - the positions land in one map
 * before any edge resolves, so the resolution never depends on the
 * walk order. */
function dressedMembersOf(options: {
  readonly space: Space;
  readonly view: LayerName;
  readonly model: LayerName;
  readonly lens: LayerName;
}): { readonly members: DressedMember[]; readonly positions: Map<string, DrawingPoint>; readonly verdicts: ViewVerdict[] } {
  const members: DressedMember[] = [];
  const positions = new Map<string, DrawingPoint>();
  const verdicts: ViewVerdict[] = [];
  const seen = new Set<string>();
  const containerKeys = options.space.keys({ layer: options.model, path: [] }).filter((key) => !NON_CONTAINER_KEYS.has(key));
  for (const containerKey of containerKeys) {
    const container = options.space.read({ layer: options.model, path: [], key: containerKey });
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
      ([closureLayer, closurePath]) => closureLayer === options.model && closurePath.length === 1 && closurePath[0] !== containerKey,
    );
    if (isUnion) {
      continue;
    }
    for (const memberKey of options.space.keys({ layer: container.layer, path: container.path })) {
      const memberPath = asLayerPath([...container.path, memberKey]);
      // One member is drawn ONCE, at its first container in the
      // model's key order.
      const address = `${container.layer}/${memberPath.join("/")}`;
      if (seen.has(address)) {
        continue;
      }
      const reading = dressedMemberOf({
        space: options.space,
        view: options.view,
        model: options.model,
        lens: options.lens,
        containerKey,
        container,
        memberKey,
        memberPath,
      });
      if (reading === null) {
        continue;
      }
      seen.add(address);
      if (reading.member.position !== null) {
        positions.set(address, reading.member.position);
      }
      members.push(reading.member);
      verdicts.push(...reading.verdicts);
    }
  }
  return { members, positions, verdicts };
}

/** One edge end resolved against the complete position map: the
 * addressed node's position (null when the end is no address at all,
 * or addresses a node that is not drawn and positioned). */
function resolvedEndOf(options: { readonly positions: Map<string, DrawingPoint>; readonly address: unknown }): DrawingPoint | null {
  if (!(options.address instanceof AddressView)) {
    return null;
  }
  return options.positions.get(`${options.address.layer}/${options.address.path.join("/")}`) ?? null;
}

/** Pass 2 of the drawing walk: the nodes as dressed, the edges
 * resolved against the complete position map - every dangling end
 * stated as its own verdict, the end that dangles saying which. */
function drawnPartsOf(options: {
  readonly space: Space;
  readonly members: readonly DressedMember[];
  readonly positions: Map<string, DrawingPoint>;
}): { readonly nodes: DrawnNode[]; readonly edges: DrawnEdge[]; readonly verdicts: ViewVerdict[] } {
  const nodes: DrawnNode[] = [];
  const edges: DrawnEdge[] = [];
  const verdicts: ViewVerdict[] = [];
  for (const member of options.members) {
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
    const from = resolvedEndOf({ positions: options.positions, address: options.space.read({ layer: member.layer, path: member.path, key: "source" }) });
    const to = resolvedEndOf({ positions: options.positions, address: options.space.read({ layer: member.layer, path: member.path, key: "target" }) });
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
  return { nodes, edges, verdicts };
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
  const dressed = dressedMembersOf({ space: options.space, view: options.view, model, lens });
  const parts = drawnPartsOf({ space: options.space, members: dressed.members, positions: dressed.positions });
  const verdicts = [...unknownShapeVerdictsOf({ space: options.space, lens }), ...dressed.verdicts, ...parts.verdicts];
  return { view: options.view, model, lens, nodes: parts.nodes, edges: parts.edges, verdicts };
}
