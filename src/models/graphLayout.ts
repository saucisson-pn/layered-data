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

/** The clearance a corridor keeps away from a foreign pill. */
const CORRIDOR_CLEARANCE = 6;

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

/** The order-space positions of every node of the wrapped rows. */
function orderPositionsOf(rows: readonly LayoutRow[]): Readonly<Record<string, OrderPosition>> {
  const positions: Record<string, OrderPosition> = {};
  rows.forEach((row, rowIndex) => {
    row.names.forEach((name, rank) => {
      positions[name] = { row: rowIndex, rank };
    });
  });
  return positions;
}

/** Whether two segments intersect (the strict cross-product test; collinear segments never cross). */
function segmentsIntersect(options: { a: GraphPoint; b: GraphPoint; c: GraphPoint; d: GraphPoint }): boolean {
  const { a, b, c, d } = options;
  const cross = (p: GraphPoint, q: GraphPoint, r: GraphPoint): number => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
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
    return { a: { x: from?.rank ?? 0, y: from?.row ?? 0 }, b: { x: to?.rank ?? 0, y: to?.row ?? 0 } };
  });
  let count = 0;
  for (let first = 0; first < segments.length; first += 1) {
    for (let second = first + 1; second < segments.length; second += 1) {
      const s = segments[first];
      const t = segments[second];
      if (s === undefined || t === undefined) continue;
      if (segmentsIntersect({ a: s.a, b: s.b, c: t.a, d: t.b })) {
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
      const keyed = row.names.map((name, current) => {
        const foreign = (neighbors[name] ?? []).filter((other) => positions[other] !== undefined && positions[other]?.row !== rowIndex);
        if (foreign.length === 0) {
          return { name, key: current };
        }
        const mean = foreign.reduce((total, other) => total + rankOf(other), 0) / foreign.length;
        return { name, key: mean };
      });
      row.names.sort((first, second) => {
        const firstKey = keyed.find((entry) => entry.name === first)?.key ?? 0;
        const secondKey = keyed.find((entry) => entry.name === second)?.key ?? 0;
        return firstKey - secondKey;
      });
      row.names.forEach((name, rank) => {
        positions[name] = { row: rowIndex, rank };
      });
    }
  };
  for (let round = 0; round < 3; round += 1) {
    sweep(true);
    sweep(false);
  }
  let improved = true;
  let guard = 0;
  while (improved && guard < 16) {
    improved = false;
    guard += 1;
    for (const row of options.rows) {
      for (let position = 0; position + 1 < row.names.length; position += 1) {
        const before = measureOrderCrossings({ edges: options.inventory.edges, positions });
        const first = row.names[position];
        const second = row.names[position + 1];
        if (first === undefined || second === undefined) continue;
        row.names[position] = second;
        row.names[position + 1] = first;
        const after = measureOrderCrossings({ edges: options.inventory.edges, positions });
        if (after >= before) {
          row.names[position] = first;
          row.names[position + 1] = second;
        } else {
          const firstPos = positions[first];
          const secondPos = positions[second];
          if (firstPos !== undefined && secondPos !== undefined) {
            positions[first] = { row: firstPos.row, rank: secondPos.rank };
            positions[second] = { row: secondPos.row, rank: firstPos.rank };
          }
          improved = true;
        }
      }
    }
  }
}

/** The x a vertical corridor may run at: the nearest free position to the desired one. */
function corridorX(options: { desired: number; pillsByRow: readonly (readonly GraphPill[])[]; crossedRows: readonly number[] }): number {
  const blocked: Array<{ lo: number; hi: number }> = [];
  for (const rowIndex of options.crossedRows) {
    for (const pill of options.pillsByRow[rowIndex] ?? []) {
      blocked.push({ lo: pill.x - CORRIDOR_CLEARANCE, hi: pill.x + pill.width + CORRIDOR_CLEARANCE });
    }
  }
  const free = (x: number): boolean => blocked.every((interval) => x < interval.lo || x > interval.hi);
  if (free(options.desired)) {
    return options.desired;
  }
  const candidates: number[] = [];
  for (const interval of blocked) {
    candidates.push(interval.lo - CORRIDOR_CLEARANCE, interval.hi + CORRIDOR_CLEARANCE);
  }
  candidates.sort((first, second) => Math.abs(first - options.desired) - Math.abs(second - options.desired) || first - second);
  for (const candidate of candidates) {
    if (free(candidate)) {
      return candidate;
    }
  }
  // Unreachable in practice: the gaps between the pills of a wrapped
  // row are at least two clearances wide, so a free candidate always
  // exists; the desired position is the honest fallback and the
  // routing property test would catch the violation loudly.
  return options.desired;
}

/** Deduplicates consecutive equal points of a route. */
function dedupePoints(points: readonly GraphPoint[]): GraphPoint[] {
  const out: GraphPoint[] = [];
  for (const point of points) {
    const last = out[out.length - 1];
    if (last === undefined || last.x !== point.x || last.y !== point.y) {
      out.push(point);
    }
  }
  return out;
}

/**
 * Lays out the whole refinement graph inside the width budget: the
 * levels wrap (#202), the order minimizes measured crossings (#214),
 * and every edge is routed through the empty channels with a
 * corridor that avoids every foreign pill (#360). Deterministic: the
 * same inventory and width always answer the same geometry.
 */
export function layoutRefinementGraph(options: LayoutRefinementGraphOptions): GraphGeometry {
  const available = Math.max(options.width - 2 * GRAPH_PAD, pillWidth({ label: "x" }));
  const widths: Record<string, number> = {};
  for (const layer of options.inventory.layers) {
    widths[layer.name] = pillWidth({ label: layer.name });
  }
  // The levels: one per generation, their names initially sorted -
  // the stable order of every list (original #223).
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
    for (const wrapped of wrapLevel({ names, widths, available })) {
      rows.push({ names: wrapped });
    }
  }
  orderRows({ inventory: options.inventory, rows });
  // The final placement: the rows in order, each row's pills centered.
  const pills: Record<string, GraphPill> = {};
  const pillsByRow: GraphPill[][] = [];
  let y = GRAPH_PAD;
  rows.forEach((row, rowIndex) => {
    const totalWidth = row.names.reduce((total, name) => total + (widths[name] ?? 0), 0) + PILL_GAP_X * Math.max(0, row.names.length - 1);
    let x = GRAPH_PAD + Math.max(0, (available - totalWidth) / 2);
    const placed: GraphPill[] = [];
    for (const name of row.names) {
      const width = widths[name] ?? 0;
      const pill: GraphPill = { name, x, y, width, height: PILL_HEIGHT, row: rowIndex };
      placed.push(pill);
      pills[name] = pill;
      x += width + PILL_GAP_X;
    }
    pillsByRow.push(placed);
    y += PILL_HEIGHT + ROW_GAP;
  });
  const rowY = (row: number): number => pillsByRow[row]?.[0]?.y ?? GRAPH_PAD;
  const channelBelow = (row: number): number => rowY(row) + PILL_HEIGHT + ROW_GAP / 2;
  const routes: GraphEdgeRoute[] = [];
  for (const edge of options.inventory.edges) {
    const source = pills[edge.from];
    const target = pills[edge.to];
    if (source === undefined || target === undefined) {
      continue;
    }
    const points: GraphPoint[] = [];
    const sourceRow = source.row;
    const targetRow = target.row;
    if (targetRow === sourceRow) {
      // Same row: the route dips into the channel below and comes
      // back up to the target's bottom edge.
      const channel = channelBelow(sourceRow);
      points.push(
        { x: source.x + source.width / 2, y: source.y + source.height },
        { x: source.x + source.width / 2, y: channel },
        { x: target.x + target.width / 2, y: channel },
        { x: target.x + target.width / 2, y: target.y + target.height },
      );
    } else if (targetRow > sourceRow) {
      // Downward: out of the source's bottom edge, through the
      // channel below its row, down a corridor that avoids every
      // crossed row's pills, along the channel above the target,
      // and in through the target's top edge.
      const crossedRows: number[] = [];
      for (let row = sourceRow + 1; row < targetRow; row += 1) {
        crossedRows.push(row);
      }
      const corridor = corridorX({ desired: target.x + target.width / 2, pillsByRow, crossedRows });
      const startChannel = channelBelow(sourceRow);
      const endChannel = channelBelow(targetRow - 1);
      points.push(
        { x: source.x + source.width / 2, y: source.y + source.height },
        { x: source.x + source.width / 2, y: startChannel },
        { x: corridor, y: startChannel },
        { x: corridor, y: endChannel },
        { x: target.x + target.width / 2, y: endChannel },
        { x: target.x + target.width / 2, y: target.y },
      );
    } else {
      // Upward: the mirror - out of the source's top edge, through
      // the channel above its row, up a corridor, along the channel
      // below the target, and in through the target's bottom edge.
      const crossedRows: number[] = [];
      for (let row = targetRow + 1; row < sourceRow; row += 1) {
        crossedRows.push(row);
      }
      const corridor = corridorX({ desired: target.x + target.width / 2, pillsByRow, crossedRows });
      const startChannel = channelBelow(sourceRow - 1);
      const endChannel = channelBelow(targetRow);
      points.push(
        { x: source.x + source.width / 2, y: source.y },
        { x: source.x + source.width / 2, y: startChannel },
        { x: corridor, y: startChannel },
        { x: corridor, y: endChannel },
        { x: target.x + target.width / 2, y: endChannel },
        { x: target.x + target.width / 2, y: target.y + target.height },
      );
    }
    routes.push({ kind: edge.kind, from: edge.from, to: edge.to, points: dedupePoints(points) });
  }
  const lastRow = rows.length - 1;
  const height = lastRow >= 0 ? rowY(lastRow) + PILL_HEIGHT + GRAPH_PAD : 2 * GRAPH_PAD;
  const placedWidth = Object.values(pills).reduce((max, pill) => Math.max(max, pill.x + pill.width), 0);
  const straightCrossings = (() => {
    const segments = options.inventory.edges.map((edge) => {
      const from = pills[edge.from];
      const to = pills[edge.to];
      return {
        a: { x: (from?.x ?? 0) + (from?.width ?? 0) / 2, y: (from?.y ?? 0) + (from?.height ?? 0) / 2 },
        b: { x: (to?.x ?? 0) + (to?.width ?? 0) / 2, y: (to?.y ?? 0) + (to?.height ?? 0) / 2 },
      };
    });
    let count = 0;
    for (let first = 0; first < segments.length; first += 1) {
      for (let second = first + 1; second < segments.length; second += 1) {
        const s = segments[first];
        const t = segments[second];
        if (s === undefined || t === undefined) continue;
        if (segmentsIntersect({ a: s.a, b: s.b, c: t.a, d: t.b })) {
          count += 1;
        }
      }
    }
    return count;
  })();
  return {
    width: Math.min(options.width, Math.ceil(placedWidth) + GRAPH_PAD),
    height: Math.ceil(height),
    pills: Object.values(pills).sort((first, second) => first.row - second.row || first.x - second.x),
    routes,
    crossings: straightCrossings,
  };
}

/** Fields of the rounded path serialization. */
export interface RoundedPathOptions {
  readonly points: readonly GraphPoint[];
  readonly radius: number;
}

/**
 * Serializes a polyline as an SVG path with rounded corners: every
 * corner becomes a quadratic curve of the given radius, clamped to
 * half the shorter adjacent segment so the curve never overshoots.
 */
export function roundedPathOf(options: RoundedPathOptions): string {
  const { points, radius } = options;
  if (points.length === 0) {
    return "";
  }
  const first = points[0];
  if (first === undefined) {
    return "";
  }
  if (points.length === 1) {
    return `M ${first.x} ${first.y}`;
  }
  let path = `M ${first.x} ${first.y}`;
  for (let index = 1; index < points.length - 1; index += 1) {
    const previous = points[index - 1];
    const corner = points[index];
    const next = points[index + 1];
    if (previous === undefined || corner === undefined || next === undefined) {
      continue;
    }
    const toCorner = Math.hypot(corner.x - previous.x, corner.y - previous.y);
    const fromCorner = Math.hypot(next.x - corner.x, next.y - corner.y);
    const r = Math.min(radius, toCorner / 2, fromCorner / 2);
    const inX = previous.x + ((corner.x - previous.x) * r) / toCorner;
    const inY = previous.y + ((corner.y - previous.y) * r) / toCorner;
    const outX = corner.x + ((next.x - corner.x) * r) / fromCorner;
    const outY = corner.y + ((next.y - corner.y) * r) / fromCorner;
    path += ` L ${inX} ${inY} Q ${corner.x} ${corner.y} ${outX} ${outY}`;
  }
  const last = points[points.length - 1];
  if (last !== undefined) {
    path += ` L ${last.x} ${last.y}`;
  }
  return path;
}

/** Fields of the pill-traversal check, the layout's own property (original #360's d2b). */
export interface RouteViolationsOptions {
  readonly geometry: GraphGeometry;
}

/** Whether a point is strictly inside a pill. */
function pointInsidePill(options: { point: GraphPoint; pill: GraphPill }): boolean {
  const { point, pill } = options;
  return point.x > pill.x && point.x < pill.x + pill.width && point.y > pill.y && point.y < pill.y + pill.height;
}

/**
 * The violations of the channel-routing property: every edge must
 * carry a route, and no sampled point of a route may sit strictly
 * inside a pill that is neither its source nor its target. The
 * segments are sampled densely - the same check the original's
 * pages harness ran.
 */
export function routeViolationsOf(options: RouteViolationsOptions): readonly string[] {
  const violations: string[] = [];
  for (const route of options.geometry.routes) {
    if (route.points.length < 2) {
      violations.push(`unrouted edge: ${route.from} -> ${route.to}`);
      continue;
    }
    let escaped = false;
    for (let index = 0; index + 1 < route.points.length && !escaped; index += 1) {
      const a = route.points[index];
      const b = route.points[index + 1];
      if (a === undefined || b === undefined) {
        continue;
      }
      const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y)));
      for (let step = 0; step <= steps && !escaped; step += 1) {
        const t = step / steps;
        const point = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
        for (const pill of options.geometry.pills) {
          if (pill.name !== route.from && pill.name !== route.to && pointInsidePill({ point, pill })) {
            violations.push(`route ${route.from} -> ${route.to} crosses the pill ${pill.name}`);
            escaped = true;
            break;
          }
        }
      }
    }
  }
  return [...new Set(violations)];
}
