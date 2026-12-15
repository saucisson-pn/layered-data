// The view geometry model (rebuild item 49, original #285): the
// resolution of the positions and the sizes a drawing reads - the
// datum stays RAW in the corpus (positions-scheme's own words: "the
// datum stays raw: resolution lives in the reader"), and THIS is the
// reader. The positions resolve in the systems the corpus poses: the
// grid (Cartesian axes, x and y, a relative datum adding component by
// component to its cited anchor) and the pole (r and theta degrees,
// zero east, CLOCKWISE in the drawing sense - y grows down, so a
// positive theta turns the way the eye expects on screen). A chain
// resolves at the first absolute point; the frame does not rotate
// (rotation would be an axis to name); a cycle is a stated null,
// never a guess and never a loop. The sizes are node-sizes' own data:
// a per-vertex scale factor and an angle in degrees, the cascade the
// corpus names (the viewpoint decides, else the model carries, else
// the defaults apply - a node without a datum keeps its template's
// sizes: scale 1, angle 0).

import { AddressView } from "../domain/addresses.ts";
import { asLayerPath } from "../domain/identifiers.ts";
import type { LayerName, LayerPath } from "../domain/identifiers.ts";
import type { Space } from "../domain/space.ts";

/** One resolved point in the drawing's plane (y grows down, the drawing sense). */
export interface DrawingPoint {
  readonly x: number;
  readonly y: number;
}

/** The degrees-to-radians constant. */
const DEGREES_PER_RADIAN = 180 / Math.PI;

/** The depth beyond which a relative chain is refused: the corpus's
 * chains are short (a template's locals hang from a seat, the seat
 * from the table); a chain this long is a cycle wearing a disguise. */
const MAX_RELATIVE_DEPTH = 16;

/** The per-node size datum: the scale factor and the orientation
 * angle in degrees (drawing sense, y down - a positive angle turns
 * clockwise on screen). */
export interface NodeSize {
  readonly scale: number;
  readonly angle: number;
}

/** The default size: the template's own - scale one, no rotation. */
export const DEFAULT_NODE_SIZE: NodeSize = { scale: 1, angle: 0 };

/** Reads one finite number through the space, null when absent or not a number. */
function numberOf(options: { readonly space: Space; readonly layer: LayerName; readonly path: LayerPath; readonly key: string }): number | null {
  const value = options.space.read({ layer: options.layer, path: options.path, key: options.key });
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Reads the relative_to anchor of one position: an address view of
 * another position, null when the datum is absolute. */
function anchorOf(options: { readonly space: Space; readonly layer: LayerName; readonly path: LayerPath }): { readonly layer: LayerName; readonly path: LayerPath } | null {
  const value = options.space.read({ layer: options.layer, path: options.path, key: "relative_to" });
  if (!(value instanceof AddressView)) {
    return null;
  }
  return { layer: value.layer, path: value.path };
}

/** The cited anchor's resolved point: the origin when the datum is
 * absolute, null when the anchor does not resolve (a stated null, the
 * caller's to propagate). */
function anchorPoint(options: { readonly space: Space; readonly layer: LayerName; readonly path: LayerPath; readonly visited: ReadonlySet<string> }): DrawingPoint | null {
  const anchor = anchorOf({ space: options.space, layer: options.layer, path: options.path });
  if (anchor === null) {
    return { x: 0, y: 0 };
  }
  return positionAt({ space: options.space, layer: anchor.layer, path: anchor.path, visited: options.visited });
}

/** The pole's seat: r and theta degrees around the cited anchor - zero
 * east, clockwise in the drawing sense (y grows down, so the
 * positive-angle turn is the screen's clockwise). Null when the datum
 * is incomplete. */
function polarPoint(options: { readonly space: Space; readonly layer: LayerName; readonly path: LayerPath; readonly center: DrawingPoint }): DrawingPoint | null {
  const r = numberOf({ space: options.space, layer: options.layer, path: options.path, key: "r" });
  const theta = numberOf({ space: options.space, layer: options.layer, path: options.path, key: "theta" });
  if (r === null || theta === null) {
    return null;
  }
  const radians = theta / DEGREES_PER_RADIAN;
  return { x: options.center.x + r * Math.cos(radians), y: options.center.y + r * Math.sin(radians) };
}

/** Fields of positionAt. */
export interface PositionAtOptions {
  readonly space: Space;
  /** The layer the position node lives in. */
  readonly layer: LayerName;
  /** The position node's path (typically ["positions", "<key>"]). */
  readonly path: LayerPath;
  /** The visited anchors of the chain in flight (the cycle guard). */
  readonly visited?: ReadonlySet<string>;
}

/**
 * Resolves ONE position node to a drawing point: the grid's x and y
 * (absolute, or offsets added to the cited anchor component by
 * component), the pole's r and theta degrees (zero east, clockwise in
 * the drawing sense, around the cited anchor - the corpus's cylinder
 * keeps z out of the plane). An abstract slot is transparent - the
 * chain resolves at the first absolute point. Null when the datum is
 * incomplete, its anchor unresolvable, or the chain cycles: stated,
 * never guessed.
 */
export function positionAt(options: PositionAtOptions): DrawingPoint | null {
  const visited = new Set(options.visited);
  const ownKey = `${options.layer}/${options.path.join("/")}`;
  if (visited.has(ownKey) || visited.size >= MAX_RELATIVE_DEPTH) {
    return null;
  }
  visited.add(ownKey);
  const node = options.space.raw({ layer: options.layer, path: options.path });
  if (node === null) {
    return null;
  }
  const center = anchorPoint({ space: options.space, layer: options.layer, path: options.path, visited });
  if (center === null) {
    return null;
  }
  const system = options.space.read({ layer: options.layer, path: options.path, key: "system" });
  if (system === "polar") {
    return polarPoint({ space: options.space, layer: options.layer, path: options.path, center });
  }
  const x = numberOf({ space: options.space, layer: options.layer, path: options.path, key: "x" });
  const y = numberOf({ space: options.space, layer: options.layer, path: options.path, key: "y" });
  if (x === null || y === null) {
    return null;
  }
  // The grid's relative datum: the offsets add component by component
  // to the cited anchor's resolved point - the frame does not rotate.
  return { x: center.x + x, y: center.y + y };
}

/** Fields of positionOf. */
export interface PositionOfOptions {
  readonly space: Space;
  /** The layers that may carry the positions block, in cascade order (the viewpoint first, the model next). */
  readonly sources: readonly LayerName[];
  /** The position's member key. */
  readonly key: string;
}

/**
 * Resolves one member's position through the cascade: the viewpoint's
 * own decisions first, the model's next - the first source whose
 * positions block carries the key resolves it, and a source whose
 * datum is incomplete does NOT hide the next (the resolution answers
 * the first COMPLETE datum in cascade order).
 */
export function positionOf(options: PositionOfOptions): DrawingPoint | null {
  for (const source of options.sources) {
    if (options.space.raw({ layer: source, path: asLayerPath(["positions"]) }) === null) {
      continue;
    }
    const resolved = positionAt({ space: options.space, layer: source, path: asLayerPath(["positions", options.key]) });
    if (resolved !== null) {
      return resolved;
    }
  }
  return null;
}

/** Fields of sizeOf. */
export interface SizeOfOptions {
  readonly space: Space;
  /** The layers that may carry the sizes block, in cascade order (the viewpoint first, the model next). */
  readonly sources: readonly LayerName[];
  /** The member key the sizes block names. */
  readonly key: string;
}

/**
 * Reads one member's size datum through the cascade (node-sizes' own
 * law: the viewpoint decides, else the model carries, else the
 * defaults apply). A partial datum is honest: a scale alone keeps the
 * angle at rest, an angle alone keeps the scale at one.
 */
export function sizeOf(options: SizeOfOptions): NodeSize {
  for (const source of options.sources) {
    if (options.space.raw({ layer: source, path: asLayerPath(["sizes"]) }) === null) {
      continue;
    }
    const path = asLayerPath(["sizes", options.key]);
    const scale = numberOf({ space: options.space, layer: source, path, key: "scale" });
    const angle = numberOf({ space: options.space, layer: source, path, key: "angle" });
    if (scale === null && angle === null) {
      continue;
    }
    return { scale: scale ?? 1, angle: angle ?? 0 };
  }
  return DEFAULT_NODE_SIZE;
}
