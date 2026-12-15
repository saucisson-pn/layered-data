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

/** The barycenter sweep rounds of the row ordering (the order stabilizes long before the cap). */
const BARYCENTER_SWEEP_ROUNDS = 3;

/** The adjacent-swap descent guard: a cap against a pathological non-convergence. */
const ADJACENT_SWAP_GUARD = 16;

/** Fields of pillWidth. */
export interface PillWidthOptions {
  readonly label: string;
}

/** The measured width of one pill: the label's characters plus the padding. */
export function pillWidth(options: PillWidthOptions): number {
  return Math.ceil(options.label.length * PILL_CHAR_WIDTH) + 2 * PILL_PAD_X;
}

/** One row of the wrapped layout: the wrapped names in placement order (mutable during the descent). */
interface LayoutRow {
  readonly names: string[];
}

/** The order-space position of a node: its row and its rank inside the row. */
interface OrderPosition {
  readonly row: number;
  readonly rank: number;
}

/** Fields of layoutRefinementGraph. */
export interface LayoutRefinementGraphOptions {
  readonly inventory: WorkshopInventory;
  /** The width budget the whole graph must fit into (original #202: fit to width, no horizontal scroll). */
  readonly width: number;
}

/** Wraps one level's names into rows fitting the available width, keeping the given order stable. */
function wrapLevel(options: { names: readonly string[]; widths: Readonly<Record<string, number>>; available: number }): string[][] {
  const rows: string[][] = [];
  let current: string[] = [];
  let currentWidth = 0;
  for (const name of options.names) {
    const width = options.widths[name] ?? 0;
    const added = current.length === 0 ? width : currentWidth + PILL_GAP_X + width;
    if (current.length > 0 && added > options.available) {
      rows.push(current);
      current = [name];
      currentWidth = width;
    } else {
      current.push(name);
      currentWidth = added;
    }
  }
  if (current.length > 0) {
    rows.push(current);
  }
  return rows;
}

/** The order-space positions of every node of the wrapped rows; the caller's sweep mutates them, so they are returned mutable. */
function orderPositionsOf(rows: readonly LayoutRow[]): Record<string, OrderPosition> {
  const positions: Record<string, OrderPosition> = {};
  rows.forEach((row, rowIndex) => {
    row.names.forEach((name, rank) => {
      positions[name] = { row: rowIndex, rank };
    });
  });
  return positions;
}

/** The two segments of an intersection test, by their endpoints. */
interface SegmentPair {
  readonly firstFrom: GraphPoint;
  readonly firstTo: GraphPoint;
  readonly secondFrom: GraphPoint;
  readonly secondTo: GraphPoint;
}

/** Orientation test operands: the probe point against the base-to-end segment. */
interface OrientationOperands {
  readonly base: GraphPoint;
  readonly end: GraphPoint;
  readonly probe: GraphPoint;
}

/** Whether two segments intersect (the strict cross-product test; collinear segments never cross). */
function segmentsIntersect(options: SegmentPair): boolean {
  const { firstFrom, firstTo, secondFrom, secondTo } = options;
  const cross = (options: OrientationOperands): number =>
    (options.end.x - options.base.x) * (options.probe.y - options.base.y) -
    (options.end.y - options.base.y) * (options.probe.x - options.base.x);
  const firstFromOrientation = cross({ base: secondFrom, end: secondTo, probe: firstFrom });
  const firstToOrientation = cross({ base: secondFrom, end: secondTo, probe: firstTo });
  const secondFromOrientation = cross({ base: firstFrom, end: firstTo, probe: secondFrom });
  const secondToOrientation = cross({ base: firstFrom, end: firstTo, probe: secondTo });
  const firstStraddles = firstFromOrientation * firstToOrientation < 0;
  const secondStraddles = secondFromOrientation * secondToOrientation < 0;
  return firstStraddles && secondStraddles;
}

/** The sweep key of one node: its own index when it has no foreign neighbor, else the mean rank of those neighbors. */
function sweepKeyOf(options: { readonly name: string; readonly current: number; readonly neighbors: Readonly<Record<string, readonly string[]>>; readonly positions: Record<string, OrderPosition>; readonly rowIndex: number; readonly rankOf: (name: string) => number }): { readonly name: string; readonly key: number } {
  const foreign = (options.neighbors[options.name] ?? []).filter((other) => options.positions[other] !== undefined && options.positions[other]?.row !== options.rowIndex);
  if (foreign.length === 0) {
    return { name: options.name, key: options.current };
  }
  const mean = foreign.reduce((total, other) => total + options.rankOf(other), 0) / foreign.length;
  return { name: options.name, key: mean };
}

/** Orders two names by their sweep keys. */
function compareSweepKeys(options: { readonly keyed: readonly { readonly name: string; readonly key: number }[]; readonly first: string; readonly second: string }): number {
  const firstKey = options.keyed.find((entry) => entry.name === options.first)?.key ?? 0;
  const secondKey = options.keyed.find((entry) => entry.name === options.second)?.key ?? 0;
  return firstKey - secondKey;
}

/** Fields of the order-space crossing measurement. */
interface OrderCrossingsOptions {
  readonly edges: ReadonlyArray<{ from: string; to: string }>;
  readonly positions: Readonly<Record<string, OrderPosition>>;
}

/**
 * The measured crossing count in the order space (original #214's
 * wrapped space): one segment per edge, from the source's (row, rank)
 * to the target's, and the strict intersection count over the
 * segment pairs - the score the sweeps and the descent minimize.
 */
function measureOrderCrossings(options: OrderCrossingsOptions): number {
  const segments = options.edges.map((edge) => {
    const from = options.positions[edge.from];
    const to = options.positions[edge.to];
    return { from: { x: from?.rank ?? 0, y: from?.row ?? 0 }, to: { x: to?.rank ?? 0, y: to?.row ?? 0 } };
  });
  let count = 0;
  for (let first = 0; first < segments.length; first += 1) {
    for (let second = first + 1; second < segments.length; second += 1) {
      const firstSegment = segments[first];
      const secondSegment = segments[second];
      if (firstSegment === undefined || secondSegment === undefined) continue;
      const intersects = segmentsIntersect({
        firstFrom: firstSegment.from,
        firstTo: firstSegment.to,
        secondFrom: secondSegment.from,
        secondTo: secondSegment.to,
      });
      if (intersects) {
        count += 1;
      }
    }
  }
  return count;
}

/** Fields of the crossing descent. */
interface OrderRowsOptions {
  readonly inventory: WorkshopInventory;
  readonly rows: LayoutRow[];
}

/** The neighbors of each node across the inventory's edges. */
function neighborsByNode(inventory: WorkshopInventory): Readonly<Record<string, string[]>> {
  const neighbors: Record<string, string[]> = {};
  for (const layer of inventory.layers) {
    neighbors[layer.name] = [];
  }
  for (const edge of inventory.edges) {
    neighbors[edge.from]?.push(edge.to);
    neighbors[edge.to]?.push(edge.from);
  }
  return neighbors;
}

/**
 * Reorders the wrapped rows to minimize measured crossings
 * (original #214): barycenter sweeps top-down then bottom-up - a
 * node drifts toward the mean order-rank of its edge neighbors in
 * the other rows, ties keeping the current order - then an
 * adjacent-swap descent that keeps a swap only when the measured
 * order-space count strictly decreases. Both passes are
 * deterministic, so the same corpus always lays out the same way.
 */
function orderRows(options: OrderRowsOptions): void {
  const neighbors = neighborsByNode(options.inventory);
  const positions = orderPositionsOf(options.rows);
  const rankOf = (name: string): number => positions[name]?.rank ?? 0;
  const sweep = (topDown: boolean): void => {
    const indices = options.rows.map((_, index) => index);
    for (const rowIndex of topDown ? indices : indices.reverse()) {
      const row = options.rows[rowIndex];
      if (row === undefined) continue;
      const keyed = row.names.map((name, current) => sweepKeyOf({ name, current, neighbors, positions, rowIndex, rankOf }));
      row.names.sort((first, second) => compareSweepKeys({ keyed, first, second }));
      row.names.forEach((name, rank) => {
        positions[name] = { row: rowIndex, rank };
      });
    }
  };
  for (let round = 0; round < BARYCENTER_SWEEP_ROUNDS; round += 1) {
    sweep(true);
    sweep(false);
  }
  let improved = true;
  let guard = 0;
  while (improved && guard < ADJACENT_SWAP_GUARD) {
    improved = false;
    guard += 1;
    for (const row of options.rows) {
      for (let position = 0; position + 1 < row.names.length; position += 1) {
        if (swapImproves({ row, position, edges: options.inventory.edges, positions })) {
          improved = true;
        }
      }
    }
  }
}

/** One adjacent swap of the sweep: measures the swap, keeps it only when the crossings strictly decrease. */
function swapImproves(options: { readonly row: LayoutRow; readonly position: number; readonly edges: ReadonlyArray<{ from: string; to: string }>; readonly positions: Record<string, OrderPosition> }): boolean {
  const { row, position, edges, positions } = options;
  const before = measureOrderCrossings({ edges, positions });
  const first = row.names[position];
  const second = row.names[position + 1];
  if (first === undefined || second === undefined) return false;
  const firstPosition = positions[first];
  const secondPosition = positions[second];
  if (firstPosition === undefined || secondPosition === undefined) return false;
  const swappedFirst: OrderPosition = { row: firstPosition.row, rank: secondPosition.rank };
  const swappedSecond: OrderPosition = { row: secondPosition.row, rank: firstPosition.rank };
  const after = measureOrderCrossings({ edges, positions: { ...positions, [first]: swappedFirst, [second]: swappedSecond } });
  if (after >= before) return false;
  row.names[position] = second;
  row.names[position + 1] = first;
  positions[first] = swappedFirst;
  positions[second] = swappedSecond;
  return true;
}

/** The pill width of every layer of the inventory. */
function pillWidthsOf(options: { readonly inventory: WorkshopInventory }): Record<string, number> {
  const widths: Record<string, number> = {};
  for (const layer of options.inventory.layers) {
    widths[layer.name] = pillWidth({ label: layer.name });
  }
  return widths;
}

/** The rows of the graph: one level per generation, wrapped to the available width, then ordered. */
function buildRows(options: { readonly inventory: WorkshopInventory; readonly widths: Record<string, number>; readonly available: number }): LayoutRow[] {
  const byRank = new Map<number, string[]>();
  for (const layer of options.inventory.layers) {
    const rank = options.inventory.ranks[layer.name] ?? 0;
    const level = byRank.get(rank) ?? [];
    level.push(layer.name);
    byRank.set(rank, level);
  }
  const rows: LayoutRow[] = [];
  for (const rank of [...byRank.keys()].sort((first, second) => first - second)) {
    const names = (byRank.get(rank) ?? []).slice().sort();
    for (const wrapped of wrapLevel({ names, widths: options.widths, available: options.available })) {
      rows.push({ names: wrapped });
    }
  }
  orderRows({ inventory: options.inventory, rows });
  return rows;
}

/** The final placement: the rows in order, each row's pills centered. */
function placePills(options: { readonly rows: readonly LayoutRow[]; readonly widths: Record<string, number>; readonly available: number }): { readonly pills: Record<string, GraphPill>; readonly pillsByRow: GraphPill[][] } {
  const pills: Record<string, GraphPill> = {};
  const pillsByRow: GraphPill[][] = [];
  let y = GRAPH_PAD;
  options.rows.forEach((row, rowIndex) => {
    const totalWidth = row.names.reduce((total, name) => total + (options.widths[name] ?? 0), 0) + PILL_GAP_X * Math.max(0, row.names.length - 1);
    let x = GRAPH_PAD + Math.max(0, (options.available - totalWidth) / 2);
    const placed: GraphPill[] = [];
    for (const name of row.names) {
      const width = options.widths[name] ?? 0;
      const pill: GraphPill = { name, x, y, width, height: PILL_HEIGHT, row: rowIndex };
      placed.push(pill);
      pills[name] = pill;
      x += width + PILL_GAP_X;
    }
    pillsByRow.push(placed);
    y += PILL_HEIGHT + ROW_GAP;
  });
  return { pills, pillsByRow };
}

/** Fields of rowYOf. */
interface RowYOfOptions {
  readonly pillsByRow: readonly (readonly GraphPill[])[];
  readonly row: number;
}

/** The y of a row's first pill. */
function rowYOf(options: RowYOfOptions): number {
  return options.pillsByRow[options.row]?.[0]?.y ?? GRAPH_PAD;
}

