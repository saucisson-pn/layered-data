import type { WorkshopInventory } from "./workshopInventory.ts";

// The refinement graph layout (item 38, original #202, #214, #360): a
// pure geometry engine - the rendering stays a thin SVG shell. The
// layout answers the readability findings the original iterated
// through: levels wrap onto several rows to fit the page width
// instead of scrolling (#202), the node order minimizes measured
// edge crossings - barycenter sweeps in wrapped space plus an
// adjacent-swap descent on the measured count, both in the order
// space where a position is (row, rank in row), the classic layered
// approximation (#214) - and every edge is ROUTED through the empty
// channels: orthogonal legs, a corridor that avoids every pill of
// the rows it crosses, rounded corners, and an arrival exactly on
// the target pill's edge (#360: no curve through a pill, the
// arrowhead tip exactly on the border). The label width is a
// deterministic measured approximation shared with the renderer, so
// the geometry and the painted text agree.

/** One point of the plane, in graph units (pixels). */
export interface GraphPoint {
  readonly x: number;
  readonly y: number;
}

/** One placed pill: the node's box and its row. */
export interface GraphPill {
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly row: number;
}

/** One routed edge: its kind, its two nodes and its orthogonal route. */
export interface GraphEdgeRoute {
  readonly kind: "refines" | "use";
  readonly from: string;
  readonly to: string;
  readonly points: readonly GraphPoint[];
}

/** The whole laid-out graph: the placed pills, the routed edges and the measured crossings. */
export interface GraphGeometry {
  readonly width: number;
  readonly height: number;
  readonly pills: readonly GraphPill[];
  readonly routes: readonly GraphEdgeRoute[];
  /** The measured crossing count of the straight-center approximation - the descent's own score. */
  readonly crossings: number;
}

/** The measured label width per character, shared with the renderer's 12px monospace pill text. */
export const PILL_CHAR_WIDTH = 7.2;

/** The font size of the pill labels, kept beside the measured char width so the pair stays coherent. */
export const PILL_FONT_SIZE = 12;

/** The horizontal padding inside a pill, each side. */
export const PILL_PAD_X = 12;

/** The height of a pill. */
export const PILL_HEIGHT = 26;

/** The gap between two pills of one row. */
export const PILL_GAP_X = 12;

/** The vertical gap between two rows - the channel where horizontal legs run. */
export const ROW_GAP = 44;

/** The outer padding of the whole graph. */
export const GRAPH_PAD = 8;

/** The corner radius of the routed polylines (original #360's CORNER_RADIUS). */
export const ROUTE_CORNER_RADIUS = 6;


/** Fields of pillWidth. */
export interface PillWidthOptions {
  readonly label: string;
}

/** The measured width of one pill: the label's characters plus the padding. */
export function pillWidth(options: PillWidthOptions): number {
  return Math.ceil(options.label.length * PILL_CHAR_WIDTH) + 2 * PILL_PAD_X;
}


/** Fields of layoutRefinementGraph. */
export interface LayoutRefinementGraphOptions {
  readonly inventory: WorkshopInventory;
  /** The width budget the whole graph must fit into (original #202: fit to width, no horizontal scroll). */
  readonly width: number;
}
