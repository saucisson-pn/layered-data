import { useMemo } from "react";
import type { ReactElement } from "react";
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

/** Props of the RefinementGraph component. */
export interface RefinementGraphProps {
  readonly inventory: WorkshopInventory;
  /** The width budget the layout fits into (original #202: fit to width). */
  readonly width: number;
  /** The search filter: pills whose name does not match are faded, none hidden. */
  readonly search?: string;
  /** The active family: pills outside it are faded (original #231). */
  readonly activeFamily?: string | null;
  /** The members of each family, family name to members - computed once by the page. */
  readonly familyMembers?: Readonly<Record<string, readonly string[]>>;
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
      if (members !== undefined && !members.includes(name)) {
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
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="8"
          markerHeight="8"
          markerUnits="userSpaceOnUse"
          orient="auto"
        >
          <path d="M 0 0 L 10 5 L 0 10 z" />
        </marker>
        <marker
          id="graph-arrow-use"
          className="refinement-graph__arrow refinement-graph__arrow--use"
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="8"
          markerHeight="8"
          markerUnits="userSpaceOnUse"
          orient="auto"
        >
          <path d="M 0 0 L 10 5 L 0 10 z" />
        </marker>
      </defs>
      {geometry.routes.map((route) => (
        <path
          key={`${route.kind}:${route.from}->${route.to}`}
          className={route.kind === "refines" ? "refinement-graph__edge refinement-graph__edge--refines" : "refinement-graph__edge refinement-graph__edge--use"}
          d={roundedPathOf({ points: route.points, radius: ROUTE_CORNER_RADIUS })}
          markerEnd={route.kind === "refines" ? "url(#graph-arrow-refines)" : "url(#graph-arrow-use)"}
        />
      ))}
      {geometry.pills.map((pill) => (
        <a key={pill.name} href={`/formalism/${pill.name}`} className={isDimmed(pill.name) ? "refinement-graph__link refinement-graph__link--dimmed" : "refinement-graph__link"}>
          <rect
            className="refinement-graph__pill"
            x={pill.x}
            y={pill.y}
            width={pill.width}
            height={pill.height}
            rx="6"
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
