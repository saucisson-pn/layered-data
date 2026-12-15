import type { ReactElement, PointerEvent as ReactPointerEvent } from "react";
import { addArc, addWaypoint, arcMidpointOf, moveElement } from "../../models/modelCanvas.ts";
import type { CanvasState, PaletteEntry } from "../../models/modelCanvas.ts";
import { useAppTranslation } from "../i18n.ts";

// The editor's SVG canvas (item 41, original #198, #218 to #221):
// the full-width canvas on its fixed coordinate space, the arcs as
// polylines through their ordered inflection points, the elements as
// draggable glyphs that double as the arc tool's two-click picks.

/** The canvas's fixed coordinate space; the SVG scales to the page width. */
const CANVAS_WIDTH = 1100;
const CANVAS_HEIGHT = 520;

/** The arc arrowhead marker's geometry. */
const ARROW_MARKER_VIEW_BOX = "0 0 10 10";
const ARROW_MARKER_SIZE = 8;
const ARROW_MARKER_REF_X = 8;
const ARROW_MARKER_REF_Y = 5;
const ARROW_MARKER_PATH = "M 0 0 L 10 5 L 0 10 z";

/** The element glyph's box and ellipse, and its label's offset, in canvas coordinates. */
const ELEMENT_RECTANGLE_GLYPH = { x: -26, y: -16, width: 52, height: 32, rx: 4 } as const;
const ELEMENT_ELLIPSE_GLYPH = { rx: 28, ry: 20 } as const;
const ELEMENT_LABEL_Y = 34;

/** The arrow-key move step of a focused element, in canvas coordinates (item 42). */
const KEYBOARD_MOVE_STEP = 10;

/** The arrow keys' move deltas, keyed by the key name (item 42). */
const KEYBOARD_MOVES: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-KEYBOARD_MOVE_STEP, 0],
  ArrowRight: [KEYBOARD_MOVE_STEP, 0],
  ArrowUp: [0, -KEYBOARD_MOVE_STEP],
  ArrowDown: [0, KEYBOARD_MOVE_STEP],
};

/** The arc tool: the arc type being wired and its picked source, if any. */
export interface ArcTool {
  readonly type: string;
  readonly source: string | null;
}

/** The in-flight drag of one element. */
export interface DragState {
  readonly id: string;
  readonly deltaX: number;
  readonly deltaY: number;
}

/** Converts one pointer event into the canvas's fixed coordinate space. */
function svgPointOf(event: ReactPointerEvent<SVGElement>): { x: number; y: number } {
  const bounds = event.currentTarget.getBoundingClientRect();
  return {
    x: ((event.clientX - bounds.left) / bounds.width) * CANVAS_WIDTH,
    y: ((event.clientY - bounds.top) / bounds.height) * CANVAS_HEIGHT,
  };
}

/** The full-width SVG canvas: the arcs and the draggable elements. */
export function CanvasSvg(props: {
  readonly canvas: CanvasState;
  readonly palette: readonly PaletteEntry[];
  readonly arcTool: ArcTool | null;
  readonly selectedArc: string | null;
  readonly drag: DragState | null;
  readonly onCanvasChange: (next: CanvasState) => void;
  readonly onSelectArc: (arcId: string | null) => void;
  readonly onArcToolChange: (tool: ArcTool | null) => void;
  readonly onDragChange: (next: DragState | null) => void;
  readonly onAnnounce: (text: string) => void;
}): ReactElement {
  const { t } = useAppTranslation();
  return (
    <svg
      className="editor__canvas"
      data-testid="editor-canvas"
      viewBox={`0 0 ${CANVAS_WIDTH} ${CANVAS_HEIGHT}`}
      width="100%"
      role="application"
      aria-label={t("editor.canvas.label")}
      onKeyDown={(event) => {
        // The keyboard path of the canvas (item 42): Escape cancels
        // the connector tool and the selection; with an arc selected,
        // Enter drops the inflection point at the arc's measured
        // midpoint - the same addWaypoint op the pointer commits.
        if (event.key === "Escape") {
          props.onArcToolChange(null);
          props.onSelectArc(null);
          props.onAnnounce(t("editor.keyboard-escape"));
          return;
        }
        if (event.key === "Enter" && props.selectedArc !== null) {
          const midpoint = arcMidpointOf({ state: props.canvas, arcId: props.selectedArc });
          if (midpoint !== null) {
            props.onCanvasChange(addWaypoint({ state: props.canvas, arcId: props.selectedArc, x: midpoint.x, y: midpoint.y }));
            props.onAnnounce(t("editor.waypoint-mid"));
          }
        }
      }}
      onPointerUp={(event) => {
        const point = svgPointOf(event);
        if (props.selectedArc !== null) {
          props.onCanvasChange(addWaypoint({ state: props.canvas, arcId: props.selectedArc, x: point.x, y: point.y }));
          props.onAnnounce(t("editor.waypoint-added"));
          return;
        }
        props.onDragChange(null);
      }}
    >
      <defs>
        <marker id="editor-arrow" viewBox={ARROW_MARKER_VIEW_BOX} refX={ARROW_MARKER_REF_X} refY={ARROW_MARKER_REF_Y} markerWidth={ARROW_MARKER_SIZE} markerHeight={ARROW_MARKER_SIZE} markerUnits="userSpaceOnUse" orient="auto">
          <path d={ARROW_MARKER_PATH} className="editor__arrow" />
        </marker>
      </defs>
      <rect x="0" y="0" width={CANVAS_WIDTH} height={CANVAS_HEIGHT} className="editor__canvas-bg" />
      <ArcLayer canvas={props.canvas} selectedArc={props.selectedArc} onSelectArc={props.onSelectArc} onAnnounce={props.onAnnounce} />
      <ElementLayer
        canvas={props.canvas}
        palette={props.palette}
        arcTool={props.arcTool}
        drag={props.drag}
        onCanvasChange={props.onCanvasChange}
        onSelectArc={props.onSelectArc}
        onArcToolChange={props.onArcToolChange}
        onDragChange={props.onDragChange}
        onAnnounce={props.onAnnounce}
      />
    </svg>
  );
}

/** The canvas's arcs: polylines through their ordered waypoints, each with a hitbox that selects it. */
function ArcLayer(props: {
  readonly canvas: CanvasState;
  readonly selectedArc: string | null;
  readonly onSelectArc: (arcId: string | null) => void;
  readonly onAnnounce: (text: string) => void;
}): ReactElement {
  const { t } = useAppTranslation();
  return (
    <>
      {props.canvas.arcs.map((arc) => {
        const source = props.canvas.elements.find((element) => element.id === arc.source);
        const target = props.canvas.elements.find((element) => element.id === arc.target);
        if (source === undefined || target === undefined) {
          return null;
        }
        const points = [{ x: source.x, y: source.y }, ...arc.waypoints, { x: target.x, y: target.y }];
        const polyline = points.map((point) => `${point.x},${point.y}`).join(" ");
        return (
          <g key={arc.id}>
            <polyline
              points={polyline}
              className={props.selectedArc === arc.id ? "editor__arc editor__arc--selected" : "editor__arc"}
              markerEnd="url(#editor-arrow)"
            />
            <line
              x1={points[0]?.x}
              y1={points[0]?.y}
              x2={points[1]?.x}
              y2={points[1]?.y}
              className="editor__arc-hitbox"
              tabIndex={0}
              role="button"
              aria-label={t("editor.arc-label", { id: arc.id })}
              onPointerUp={(event) => {
                event.stopPropagation();
                props.onSelectArc(arc.id);
                props.onAnnounce(t("editor.arc-selected", { id: arc.id }));
              }}
              onKeyDown={(event) => {
                // The arc is selectable from the keyboard (item 42).
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  props.onSelectArc(arc.id);
                  props.onAnnounce(t("editor.arc-selected", { id: arc.id }));
                }
              }}
            />
          </g>
        );
      })}
    </>
  );
}

/** The canvas's elements: draggable glyphs, or arc-tool picks while the tool is active. */
function ElementLayer(props: {
  readonly canvas: CanvasState;
  readonly palette: readonly PaletteEntry[];
  readonly arcTool: ArcTool | null;
  readonly drag: DragState | null;
  readonly onCanvasChange: (next: CanvasState) => void;
  readonly onSelectArc: (arcId: string | null) => void;
  readonly onArcToolChange: (tool: ArcTool | null) => void;
  readonly onDragChange: (next: DragState | null) => void;
  readonly onAnnounce: (text: string) => void;
}): ReactElement {
  const { t } = useAppTranslation();
  // The element-pick logic, shared by the pointer path and the
  // keyboard path (item 42): with the connector tool armed the pick
  // wires the arc (source first, then target).
  const pickElement = (elementId: string): void => {
    if (props.arcTool === null) {
      return;
    }
    if (props.arcTool.source === null) {
      props.onArcToolChange({ ...props.arcTool, source: elementId });
      props.onAnnounce(t("editor.palette.pick-target", { type: props.arcTool.type }));
      return;
    }
    props.onCanvasChange(addArc({ state: props.canvas, type: props.arcTool.type, source: props.arcTool.source, target: elementId }));
    props.onAnnounce(t("editor.arc-added", { type: props.arcTool.type }));
    props.onArcToolChange(null);
  };
  return (
    <>
      {props.canvas.elements.map((element) => {
        const entry = props.palette.find((candidate) => candidate.type === element.type);
        const shape = entry?.shape ?? "ellipse";
        return (
          <g
            key={element.id}
            className="editor__element"
            transform={`translate(${element.x}, ${element.y})`}
            role="button"
            tabIndex={0}
            aria-label={element.type}
            onPointerDown={(event) => {
              event.stopPropagation();
              if (props.arcTool !== null) {
                pickElement(element.id);
                return;
              }
              const point = svgPointOf(event);
              props.onDragChange({ id: element.id, deltaX: point.x - element.x, deltaY: point.y - element.y });
              props.onSelectArc(null);
            }}
            onKeyDown={(event) => {
              // The keyboard path (item 42): Enter or Space wires the
              // armed connector, the arrow keys move the element by
              // the step - the same moveElement op the drag commits.
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                pickElement(element.id);
                return;
              }
              const delta = KEYBOARD_MOVES[event.key];
              if (delta === undefined) {
                return;
              }
              event.preventDefault();
              props.onCanvasChange(moveElement({ state: props.canvas, id: element.id, x: element.x + delta[0], y: element.y + delta[1] }));
              props.onAnnounce(t("editor.moved", { id: element.id }));
            }}
            onPointerMove={(event) => {
              if (props.drag?.id !== element.id) {
                return;
              }
              const point = svgPointOf(event);
              props.onCanvasChange(
                moveElement({ state: props.canvas, id: element.id, x: point.x - props.drag.deltaX, y: point.y - props.drag.deltaY }),
              );
            }}
            onPointerUp={(event) => {
              event.stopPropagation();
              props.onDragChange(null);
            }}
          >
            {shape === "rectangle" ? (
              <rect {...ELEMENT_RECTANGLE_GLYPH} className="editor__glyph" style={{ fill: entry?.fill ?? undefined, stroke: entry?.stroke ?? undefined }} />
            ) : (
              <ellipse {...ELEMENT_ELLIPSE_GLYPH} className="editor__glyph" style={{ fill: entry?.fill ?? undefined, stroke: entry?.stroke ?? undefined }} />
            )}
            <text y={ELEMENT_LABEL_Y} textAnchor="middle" className="editor__element-label">
              {element.id}
            </text>
          </g>
        );
      })}
    </>
  );
}
