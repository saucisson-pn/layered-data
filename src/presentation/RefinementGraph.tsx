import { useMemo } from "react";
import type { ReactElement } from "react";
import type { LayerName } from "../domain/identifiers.ts";
import type { WorkshopInventory } from "../models/workshopInventory.ts";
import {
  PILL_FONT_SIZE,
  ROUTE_CORNER_RADIUS,
  layoutRefinementGraph,
  roundedPathOf,
} from "../models/graphLayout.ts";
import { useAppTranslation } from "./i18n.ts";

// The shared refinement graph (item 38, original #217): the one SVG
// rendering of the corpus's refinement DAG - the Hierarchy page and,
// from item 39 on, the workshop header use the same component, never
// two parallel renderers. The geometry is the pure engine of
// src/models/graphLayout.ts (wrapped levels, minimized crossings,
// channel-routed edges); this file only paints it: pills as real
// links (the address is the artifact), the two edge kinds drawn
// distinctly (inheritance solid, use dashed, original #235), the
// arrowhead in userSpaceOnUse with its tip exactly on the target
// border (original #214), and the unselected pills faded but readable
// (original #202). The fade keeps the label at full contrast and
// lowers the pill's fill alone - the contrast audit of item 42 will
// judge the pair in both themes.

/** The arrowhead marker geometry, named once and shared by both markers. */
const ARROW_MARKER_VIEWBOX = "0 0 10 10";
const ARROW_MARKER_REFX = 8;
const ARROW_MARKER_REFY = 5;
const ARROW_MARKER_WIDTH = 8;
const ARROW_MARKER_HEIGHT = 8;
const ARROW_MARKER_PATH = "M 0 0 L 10 5 L 0 10 z";

/** The route prefix of the single formalism page. */
const FORMALISM_ROUTE_PREFIX = "/formalism/";

/** The edge CSS class of one edge kind; the never guard makes a new kind a compile error here. */
function edgeClassOf(kind: "refines" | "use"): string {
  switch (kind) {
    case "refines":
      return "refinement-graph__edge refinement-graph__edge--refines";
    case "use":
      return "refinement-graph__edge refinement-graph__edge--use";
    default: {
      const exhaustive: never = kind;
      return exhaustive;
    }
  }
}

/** The arrowhead marker of one edge kind; same never guard. */
function edgeMarkerOf(kind: "refines" | "use"): string {
  switch (kind) {
    case "refines":
      return "url(#graph-arrow-refines)";
    case "use":
      return "url(#graph-arrow-use)";
    default: {
      const exhaustive: never = kind;
      return exhaustive;
    }
  }
}

/** Props of the RefinementGraph component. */
export interface RefinementGraphProps {
  readonly inventory: WorkshopInventory;
  /** The width budget the layout fits into (original #202: fit to width). */
  readonly width: number;
  /** The search filter: pills whose name does not match are faded, none hidden. */
  readonly search?: string;
  /** The active family: pills outside it are faded (original #231). */
  readonly activeFamily?: LayerName | null;
  /** The members of each family, family name to members - computed once by the page. */
  readonly familyMembers?: Readonly<Record<LayerName, readonly LayerName[]>>;
}

/** The RefinementGraph: the corpus's refinement DAG, one shared renderer. */
export function RefinementGraph(props: RefinementGraphProps): ReactElement {
  const { t } = useAppTranslation();
  const geometry = useMemo(() => layoutRefinementGraph({ inventory: props.inventory, width: props.width }), [props.inventory, props.width]);
  const search = (props.search ?? "").trim().toLowerCase();
  const isDimmed = (name: string): boolean => {
    if (search !== "" && !name.toLowerCase().includes(search)) {
      return true;
    }
    if (props.activeFamily !== null && props.activeFamily !== undefined && props.activeFamily !== "") {
      const members = props.familyMembers?.[props.activeFamily];
      // Pill names are layer names by construction (the inventory's keys), so the cast is sound.
      if (members !== undefined && !members.includes(name as LayerName)) {
        return true;
      }
    }
    return false;
  };
  return (
    <svg
      className="refinement-graph"
      data-testid="refinement-graph"
      viewBox={`0 0 ${geometry.width} ${geometry.height}`}
      width="100%"
      role="img"
      aria-label={t("graph.aria", { count: geometry.pills.length, edges: geometry.routes.length })}
    >
      <defs>
        <marker
          id="graph-arrow-refines"
          className="refinement-graph__arrow refinement-graph__arrow--refines"
          viewBox={ARROW_MARKER_VIEWBOX}
          refX={ARROW_MARKER_REFX}
          refY={ARROW_MARKER_REFY}
          markerWidth={ARROW_MARKER_WIDTH}
          markerHeight={ARROW_MARKER_HEIGHT}
          markerUnits="userSpaceOnUse"
          orient="auto"
        >
          <path d={ARROW_MARKER_PATH} />
        </marker>
        <marker
          id="graph-arrow-use"
          className="refinement-graph__arrow refinement-graph__arrow--use"
          viewBox={ARROW_MARKER_VIEWBOX}
          refX={ARROW_MARKER_REFX}
          refY={ARROW_MARKER_REFY}
          markerWidth={ARROW_MARKER_WIDTH}
          markerHeight={ARROW_MARKER_HEIGHT}
          markerUnits="userSpaceOnUse"
          orient="auto"
        >
          <path d={ARROW_MARKER_PATH} />
        </marker>
      </defs>
      {geometry.routes.map((route) => (
        <path
          key={`${route.kind}:${route.from}->${route.to}`}
          className={edgeClassOf(route.kind)}
          d={roundedPathOf({ points: route.points, radius: ROUTE_CORNER_RADIUS })}
          markerEnd={edgeMarkerOf(route.kind)}
        />
      ))}
      {geometry.pills.map((pill) => (
        <a key={pill.name} href={`${FORMALISM_ROUTE_PREFIX}${pill.name}`} className={isDimmed(pill.name) ? "refinement-graph__link refinement-graph__link--dimmed" : "refinement-graph__link"}>
          <rect
            className="refinement-graph__pill"
            x={pill.x}
            y={pill.y}
            width={pill.width}
            height={pill.height}
            rx={ROUTE_CORNER_RADIUS}
          />
          <text
            className="refinement-graph__label"
            x={pill.x + pill.width / 2}
            y={pill.y + pill.height / 2}
            fontSize={PILL_FONT_SIZE}
            textAnchor="middle"
            dominantBaseline="central"
          >
            {pill.name}
          </text>
        </a>
      ))}
    </svg>
  );
}
