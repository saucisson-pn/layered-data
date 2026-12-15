import { isDictionary } from "../domain/addresses.ts";
import type { RawTree, RawValue } from "../domain/addresses.ts";

// The model canvas (item 41, original #218 to #221): the pure model
// of the graphical editor's state. The palette is DERIVED, never
// listed: the display formalism's compiled tree declares each member
// type's glyph (its shape, label, fill, stroke - the corpus's own
// display vocabulary), and the editor's palette shows exactly those
// types for exactly the chosen formalism (original #218: no foreign
// elements, shapes not names). The canvas state carries the placed
// elements with their positions (drag: original #219), the arcs
// with their ordered inflection points (original #220), and the
// validation the live region announces - every verdict measured off
// the state, never asserted.

/** One palette entry: a member type with its declared glyph. */
export interface PaletteEntry {
  /** The member type this entry instantiates (the display's own vocabulary). */
  readonly type: string;
  /** The declared shape: ellipse, rectangle, line - the display's own words. */
  readonly shape: string;
  readonly label: string | null;
  readonly fill: string | null;
  readonly stroke: string | null;
  /** The declared port count of a connector type, null for a node type. */
  readonly ports: number | null;
}

/** One placed element of the canvas. */
export interface CanvasElement {
  readonly id: string;
  readonly type: string;
  readonly x: number;
  readonly y: number;
}

/** One inflection point of an arc (original #220). */
export interface CanvasWaypoint {
  readonly x: number;
  readonly y: number;
}

/** One arc of the canvas. */
export interface CanvasArc {
  readonly id: string;
  readonly type: string;
  readonly source: string;
  readonly target: string;
  readonly waypoints: readonly CanvasWaypoint[];
}

/** The canvas state: the model being drawn and its two populations. */
export interface CanvasState {
  readonly model: Readonly<{ name: string; formalism: string; display: string }>;
  readonly elements: readonly CanvasElement[];
  readonly arcs: readonly CanvasArc[];
}

/** The next element id: e1, e2, ... deterministic, unique inside one session. */
function nextElementId(elements: readonly CanvasElement[]): string {
  let max = 0;
  for (const element of elements) {
    const match = /^e(\d+)$/.exec(element.id);
    if (match !== null) {
      const value = Number(match[1]);
      if (Number.isFinite(value) && value > max) {
        max = value;
      }
    }
  }
  return `e${max + 1}`;
}

/** The next arc id: a1, a2, ... deterministic, unique inside one session. */
function nextArcId(arcs: readonly CanvasArc[]): string {
  let max = 0;
  for (const arc of arcs) {
    const match = /^a(\d+)$/.exec(arc.id);
    if (match !== null) {
      const value = Number(match[1]);
      if (Number.isFinite(value) && value > max) {
        max = value;
      }
    }
  }
  return `a${max + 1}`;
}

/** Fields of paletteOf. */
export interface PaletteOfOptions {
  /** The compiled trees of the corpus (the build-time corpus of item 38). */
  readonly trees: Readonly<Record<string, RawTree>>;
  /** The display formalism whose declared glyphs the palette lists. */
  readonly display: string;
}

/**
 * The palette of one display formalism (original #218): every member
 * type of its specification that declares a glyph - the shape, the
 * label key, the colors, the ports. The entries are the display's own
 * declaration order; a display without declared glyphs answers an
 * empty palette, stated as what it is.
 */
export function paletteOf(options: PaletteOfOptions): readonly PaletteEntry[] {
  const root = options.trees[options.display];
  if (root === undefined) {
    return [];
  }
  const specification = root["specification"];
  if (!isDictionary(specification)) {
    return [];
  }
  const entries: PaletteEntry[] = [];
  for (const [type, value] of Object.entries(specification)) {
    if (!isDictionary(value)) {
      continue;
    }
    const display = value["display"];
    if (!isDictionary(display) || typeof display["shape"] !== "string") {
      continue;
    }
    const text = (glyph: RawValue): string | null => (typeof glyph === "string" ? glyph : null);
    const ports = display["ports"];
    entries.push({
      type,
      shape: display["shape"],
      label: text(display["label"] ?? null),
      fill: text(display["fill"] ?? null),
      stroke: text(display["stroke"] ?? null),
      ports: typeof ports === "number" ? ports : null,
    });
  }
  return entries;
}

/** Fields of displayCandidatesOf. */
export interface DisplayCandidatesOfOptions {
  readonly trees: Readonly<Record<string, RawTree>>;
  readonly inventoryRefines: Readonly<Record<string, readonly string[]>>;
  /** The formalism the model refines. */
  readonly formalism: string;
}

/**
 * The display formalisms of one model formalism (the generic
 * mechanism, original #218): the corpus layers whose declared
 * refinement list includes the formalism - the display pairs itself
 * with what it draws, and nothing is guessed from a name.
 */
export function displayCandidatesOf(options: DisplayCandidatesOfOptions): readonly string[] {
  const candidates: string[] = [];
  for (const [name, refines] of Object.entries(options.inventoryRefines)) {
    if (refines.includes(options.formalism) && options.trees[name] !== undefined) {
      candidates.push(name);
    }
  }
  return candidates.sort();
}

/** Fields of addElement. */
export interface AddElementOptions {
  readonly state: CanvasState;
  readonly type: string;
  readonly x: number;
  readonly y: number;
}

/** Places one element of a palette type at the given position. */
export function addElement(options: AddElementOptions): CanvasState {
  const element: CanvasElement = { id: nextElementId(options.state.elements), type: options.type, x: options.x, y: options.y };
  return { ...options.state, elements: [...options.state.elements, element] };
}

/** Fields of moveElement. */
export interface MoveElementOptions {
  readonly state: CanvasState;
  readonly id: string;
  readonly x: number;
  readonly y: number;
}

/** Moves one placed element (the drag's committed end, original #219). */
export function moveElement(options: MoveElementOptions): CanvasState {
  return {
    ...options.state,
    elements: options.state.elements.map((element) => (element.id === options.id ? { ...element, x: options.x, y: options.y } : element)),
  };
}

/** Fields of addArc. */
export interface AddArcOptions {
  readonly state: CanvasState;
  readonly type: string;
  readonly source: string;
  readonly target: string;
}

/** Adds one arc between two placed elements (an inflection-free start). */
export function addArc(options: AddArcOptions): CanvasState {
  if (!options.state.elements.some((element) => element.id === options.source) || !options.state.elements.some((element) => element.id === options.target)) {
    // An arc needs its two placed ends - the caller's clicks answer
    // the live region's honest refusal, never a dangling arc.
    return options.state;
  }
  const arc: CanvasArc = { id: nextArcId(options.state.arcs), type: options.type, source: options.source, target: options.target, waypoints: [] };
  return { ...options.state, arcs: [...options.state.arcs, arc] };
}

/** Fields of addWaypoint. */
export interface AddWaypointOptions {
  readonly state: CanvasState;
  readonly arcId: string;
  readonly x: number;
  readonly y: number;
}

/** Adds one inflection point to an arc, in click order (original #220). */
export function addWaypoint(options: AddWaypointOptions): CanvasState {
  return {
    ...options.state,
    arcs: options.state.arcs.map((arc) =>
      arc.id === options.arcId ? { ...arc, waypoints: [...arc.waypoints, { x: options.x, y: options.y }] } : arc,
    ),
  };
}

/** Fields of arcMidpointOf. */
export interface ArcMidpointOfOptions {
  readonly state: CanvasState;
  readonly arcId: string;
}

/** One point of the canvas's own coordinate space. */
export interface CanvasPoint {
  readonly x: number;
  readonly y: number;
}

/**
 * The midpoint of one arc's first segment (item 42's keyboard path):
 * between the source element and the first point after it - the
 * first inflection point when one exists, the target element
 * otherwise. Null when the arc or its ends are not placed: the
 * keyboard path answers the live region's honest refusal, never an
 * invented point.
 */
export function arcMidpointOf(options: ArcMidpointOfOptions): CanvasPoint | null {
  const arc = options.state.arcs.find((candidate) => candidate.id === options.arcId);
  if (arc === undefined) {
    return null;
  }
  const source = options.state.elements.find((element) => element.id === arc.source);
  const firstAfter = arc.waypoints[0] ?? options.state.elements.find((element) => element.id === arc.target);
  if (source === undefined || firstAfter === undefined) {
    return null;
  }
  return { x: (source.x + firstAfter.x) / 2, y: (source.y + firstAfter.y) / 2 };
}

/** One measured verdict of the canvas, announced in the live region. */
export interface CanvasVerdict {
  readonly kind: "valid" | "empty" | "arc-missing-ends" | "unknown-type";
  readonly detail: string | null;
}

/** Fields of canvasVerdictsOf. */
export interface CanvasVerdictsOfOptions {
  readonly state: CanvasState;
  /** The palette's declared types - the vocabulary the elements must speak. */
  readonly declaredTypes: readonly string[];
}

/**
 * The canvas's measured verdicts, in a stable order: the empty
 * canvas, the elements of a type the palette does not declare, the
 * arcs whose ends are not placed. The live region announces them as
 * they are - the streamed validation of the original is a local
 * read here (the same process), the accessibility contract is the
 * live region itself.
 */
export function canvasVerdictsOf(options: CanvasVerdictsOfOptions): readonly CanvasVerdict[] {
  const verdicts: CanvasVerdict[] = [];
  if (options.state.elements.length === 0 && options.state.arcs.length === 0) {
    verdicts.push({ kind: "empty", detail: null });
    return verdicts;
  }
  for (const element of options.state.elements) {
    if (!options.declaredTypes.includes(element.type)) {
      verdicts.push({ kind: "unknown-type", detail: element.type });
    }
  }
  const placed = new Set(options.state.elements.map((element) => element.id));
  for (const arc of options.state.arcs) {
    if (!placed.has(arc.source) || !placed.has(arc.target)) {
      verdicts.push({ kind: "arc-missing-ends", detail: arc.id });
    }
  }
  if (verdicts.length === 0) {
    verdicts.push({ kind: "valid", detail: null });
  }
  return verdicts;
}
