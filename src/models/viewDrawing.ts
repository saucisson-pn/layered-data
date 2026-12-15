// The view drawing model (rebuild item 48, original #284): one view
// of the inventory, drawn as data - the nodes with their dressed
// glyphs, their positions and their DECLARED LABELS, the edges with
// their resolved ends and their CURVES. Everything is a pure
// observation of the space through the display kernel's own dressing
// (drawnGlyphsOf): the member that no entry dresses is simply not
// drawn (the legal degradation the corpus names), never an error.
// The positions here are the RAW absolute ones (the grid's x and y as
// posed); the polar and relative resolutions, and the per-node sizes
// and orientation, arrive with item 49 - a node without a raw
// position carries null, stated as what it is.
// The labels are the lens's own declarations: `label = "identifier"`
// names a FIELD of the dressed node, the renderer reads that field
// through the space - the label travels as data, resolved per node,
// never baked into the lens. A display-function label (the `__fn`
// form) is kept as data by the kernel; its resolution arrives with
// item 52.

import { AddressView } from "../domain/addresses.ts";
import type { Address } from "../domain/addresses.ts";
import { drawnGlyphsOf } from "../domain/display.ts";
import type { Glyph } from "../domain/display.ts";
import { asLayerPath } from "../domain/identifiers.ts";
import type { LayerName, LayerPath } from "../domain/identifiers.ts";
import type { Space } from "../domain/space.ts";
import { viewBindingOf } from "./viewInventory.ts";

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
 * raw absolute position is posed), its dressed glyphs (the node
 * genres), and its resolved label (null when the lens declares none
 * or the declared field is absent). */
export interface DrawnNode {
  readonly container: string;
  readonly key: string;
  readonly address: Address;
  readonly position: DrawingPoint | null;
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

/** The drawing of one view: the bound model, the bound lens, the nodes and the edges. */
export interface ViewDrawing {
  readonly view: string;
  readonly model: string;
  readonly lens: string;
  readonly nodes: readonly DrawnNode[];
  readonly edges: readonly DrawnEdge[];
}

/** Fields of viewDrawingOf. */
export interface ViewDrawingOfOptions {
  readonly space: Space;
  readonly view: LayerName;
}

/** The line glyph: the edge genre, carrying its curve and its arrow. */
type LineGlyph = Extract<Glyph, { readonly shape: "line" }>;

/** Is this glyph the edge genre? */
function isLineGlyph(glyph: Glyph): glyph is LineGlyph {
  return glyph.shape === "line";
}

/** Reads the declared label of one dressed member: the lens's `label`
 * field names a FIELD of the node; the label is that field's value,
 * read through the space. A display-function label is not resolved
 * here (item 52 owns it) - null, stated. */
function declaredLabelOf(options: {
  readonly space: Space;
  readonly glyphs: readonly Glyph[];
  readonly layer: LayerName;
  readonly path: LayerPath;
}): string | null {
  for (const glyph of options.glyphs) {
    if (glyph.label === undefined || typeof glyph.label !== "string") {
      continue;
    }
    const value = options.space.read({ layer: options.layer, path: options.path, key: glyph.label });
    if (typeof value === "string") {
      return value;
    }
    if (typeof value === "number" && Number.isFinite(value)) {
      return String(value);
    }
    return null;
  }
  return null;
}

/** Reads one member's raw absolute position: the view's own positions
 * block first (the viewpoint's decisions), then the model's. Only the
 * grid's raw x and y resolve here - a polar or relative datum is
 * null, the resolution arrives with item 49. */
function rawPositionOf(options: {
  readonly space: Space;
  readonly sources: readonly LayerName[];
  readonly key: string;
}): DrawingPoint | null {
  for (const source of options.sources) {
    const node = options.space.raw({ layer: source, path: asLayerPath(["positions"]) });
    if (node === null) {
      continue;
    }
    const positionPath = asLayerPath(["positions", options.key]);
    const x = options.space.read({ layer: source, path: positionPath, key: "x" });
    const y = options.space.read({ layer: source, path: positionPath, key: "y" });
    if (typeof x === "number" && Number.isFinite(x) && typeof y === "number" && Number.isFinite(y)) {
      return { x, y };
    }
  }
  return null;
}

/**
 * Draws one view of the inventory: the bound model's members dressed
 * by the bound lens through the display kernel's own law, the nodes
 * positioned by the raw absolute data (the view's decisions first,
 * the model's next), the edges resolved to their ends' positions with
 * their curves, the labels read through the space as the lens
 * declares them. Null when the view binds no model or no lens - the
 * family viewpoint's own state, stated, never guessed (the verdict
 * chain of item 51 says it in the UI). A member no entry dresses is
 * the corpus's legal degradation: not drawn, never an error.
 */
export function viewDrawingOf(options: ViewDrawingOfOptions): ViewDrawing | null {
  const binding = viewBindingOf({ space: options.space, layer: options.view });
  if (binding.model === null || binding.display === null) {
    return null;
  }
  const model = binding.model;
  const lens = binding.display;
  // Pass 1: every dressed member, its kind and its own data - the
  // positions land in one map before any edge resolves, so the
  // resolution never depends on the walk order.
  interface DressedMember {
    readonly container: string;
    readonly key: string;
    readonly layer: LayerName;
    readonly path: LayerPath;
    readonly glyphs: readonly Glyph[];
    readonly line: LineGlyph | null;
    readonly position: DrawingPoint | null;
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
      const memberPath = asLayerPath([...container.path, memberKey]);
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
      const line = drawn.glyphs.find(isLineGlyph) ?? null;
      const position = line === null ? rawPositionOf({ space: options.space, sources: [options.view, model], key: memberKey }) : null;
      if (position !== null) {
        positions.set(`${container.layer}/${memberPath.join("/")}`, position);
      }
      members.push({
        container: containerKey,
        key: memberKey,
        layer: container.layer,
        path: memberPath,
        glyphs: drawn.glyphs,
        line,
        position,
        label: declaredLabelOf({ space: options.space, glyphs: drawn.glyphs, layer: container.layer, path: memberPath }),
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
  return { view: options.view, model, lens, nodes, edges };
}
