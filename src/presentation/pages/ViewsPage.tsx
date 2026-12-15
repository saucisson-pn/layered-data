import { useMemo } from "react";
import type { ReactElement } from "react";
import { makeSpace } from "../../domain/space.ts";
import type { WorkshopCorpus } from "../../infrastructure/corpus.ts";
import { curveControlPoint, viewDrawingOf } from "../../models/viewDrawing.ts";
import type { DrawnEdge, DrawnNode, ViewDrawing, ViewVerdict } from "../../models/viewDrawing.ts";
import { viewInventoryOf } from "../../models/viewInventory.ts";
import type { ViewInventoryEntry } from "../../models/viewInventory.ts";
import { useAppTranslation } from "../i18n.ts";

// The views page (items 38 and 51): the door became the room - every
// view of the corpus drawn from its own data, through the real chain
// (the space kernel, the dressing law, the geometry reader), with the
// drawing's own verdicts stated beside each view. The chain is TOTAL:
// it never throws, and what it cannot resolve is a verdict, never a
// raw domain error in this or any UI (item 51, finding #335). The
// verdicts are the honest reading of the drawing: the family
// viewpoint says it binds no model, an unknown shape says the lens
// declared it, and the corpus's four bound views - measured - draw
// clean.

/** One view block: the inventory entry, its drawing, its verdicts. */
interface ViewBlock {
  readonly entry: ViewInventoryEntry;
  readonly drawing: ViewDrawing | null;
}

/** The default radius of a circle whose glyph poses none. */
const DEFAULT_CIRCLE_RADIUS = 20;

/** The default half-extents of the oval genres. */
const DEFAULT_ELLIPSE_RX = 28;
const DEFAULT_ELLIPSE_RY = 20;
const DEFAULT_RECT_WIDTH = 52;
const DEFAULT_RECT_HEIGHT = 32;

/** The padding of a drawing's measured bounds. */
const DRAWING_PADDING = 40;

/** The vertical offset of a node's label below its shape's center. */
const NODE_LABEL_OFFSET = 8;

/** The arrowhead marker's id, cross-referenced by every arrowed edge. */
const ARROW_MARKER_ID = "views-arrow";

/** The arrowhead marker's view box. */
const ARROW_VIEWBOX = "0 0 10 10";

/** The arrowhead marker's reference point (near its tip) and size. */
const ARROW_REF_X = 8;
const ARROW_REF_Y = 5;
const ARROW_MARKER_SIZE = 8;

/** The arrowhead's own path. */
const ARROW_PATH = "M 0 0 L 10 5 L 0 10 z";

/** The measured bounds of a drawing's positioned nodes, padded. */
function boundsOf(options: { readonly nodes: readonly DrawnNode[] }): { minX: number; minY: number; width: number; height: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const node of options.nodes) {
    if (node.position === null) {
      continue;
    }
    minX = Math.min(minX, node.position.x);
    minY = Math.min(minY, node.position.y);
    maxX = Math.max(maxX, node.position.x);
    maxY = Math.max(maxY, node.position.y);
  }
  if (!Number.isFinite(minX)) {
    return { minX: 0, minY: 0, width: 2 * DRAWING_PADDING, height: 2 * DRAWING_PADDING };
  }
  return {
    minX: minX - DRAWING_PADDING,
    minY: minY - DRAWING_PADDING,
    width: maxX - minX + 2 * DRAWING_PADDING,
    height: maxY - minY + 2 * DRAWING_PADDING,
  };
}

/** One drawn node's shape, at its position, in its size. */
function NodeShape(props: { readonly node: DrawnNode }): ReactElement | null {
  const node = props.node;
  if (node.position === null) {
    // The missing-position verdict says this node; the canvas stays
    // silent about it - stated data, never an invented point.
    return null;
  }
  const transform = `translate(${node.position.x}, ${node.position.y}) rotate(${node.size.angle}) scale(${node.size.scale})`;
  const glyphs = node.glyphs.map((glyph, index) => {
    const key = `${node.key}-${index}`;
    if (glyph.shape === "circle") {
      return <circle key={key} r={typeof glyph.r === "number" ? glyph.r : DEFAULT_CIRCLE_RADIUS} className="views__glyph" />;
    }
    if (glyph.shape === "ellipse") {
      return <ellipse key={key} rx={DEFAULT_ELLIPSE_RX} ry={DEFAULT_ELLIPSE_RY} className="views__glyph" />;
    }
    if (glyph.shape === "rectangle" || glyph.shape === "box") {
      return <rect key={key} x={-DEFAULT_RECT_WIDTH / 2} y={-DEFAULT_RECT_HEIGHT / 2} width={DEFAULT_RECT_WIDTH} height={DEFAULT_RECT_HEIGHT} className="views__glyph" />;
    }
    if (glyph.shape === "path") {
      return <path key={key} d={typeof glyph.d === "string" ? glyph.d : ""} className="views__glyph views__glyph--path" />;
    }
    // The edge genre draws no node shape.
    if (glyph.shape === "line") {
      return null;
    }
    // Exhaustiveness guard: a new shape variant breaks compilation here.
    const exhaustive: never = glyph;
    return exhaustive;
  });
  return (
    <g transform={transform}>
      {glyphs}
      {node.label === null ? null : (
        <text y={DEFAULT_RECT_HEIGHT + NODE_LABEL_OFFSET} textAnchor="middle" className="views__node-label">
          {node.label}
        </text>
      )}
    </g>
  );
}

/** One drawn edge: the quadratic bend, its arrowhead, its label. */
function EdgeShape(props: { readonly edge: DrawnEdge }): ReactElement | null {
  const edge = props.edge;
  if (edge.from === null || edge.to === null) {
    // The dangling-edge verdict says this edge - the canvas stays
    // silent, no invented end.
    return null;
  }
  const control = curveControlPoint({ from: edge.from, to: edge.to, curve: edge.curve });
  return (
    <g>
      <path
        d={`M ${edge.from.x},${edge.from.y} Q ${control.x},${control.y} ${edge.to.x},${edge.to.y}`}
        className="views__edge"
        markerEnd={edge.arrow === null ? undefined : `url(#${ARROW_MARKER_ID})`}
      />
      {edge.label === null ? null : (
        <text x={control.x} y={control.y} textAnchor="middle" className="views__edge-label">
          {edge.label}
        </text>
      )}
    </g>
  );
}

/** The localized copy of one verdict. */
function VerdictText(props: { readonly verdict: ViewVerdict }): ReactElement {
  const { t } = useAppTranslation();
  const verdict = props.verdict;
  if (verdict.kind === "unbound-view") {
    return <>{t("views.verdict.unbound-view")}</>;
  }
  if (verdict.kind === "unknown-shape") {
    return <>{t("views.verdict.unknown-shape", { lens: verdict.lens, shape: verdict.shape })}</>;
  }
  if (verdict.kind === "missing-position") {
    return <>{t("views.verdict.missing-position", { member: verdict.member })}</>;
  }
  if (verdict.kind === "label-unresolved") {
    return <>{t("views.verdict.label-unresolved", { member: verdict.member, field: verdict.field })}</>;
  }
  if (verdict.kind === "function-refused") {
    // The reasons are literal t() calls - a computed key would be
    // invisible to the i18n extraction gate.
    let reason = t("views.verdict.reason.syntax");
    if (verdict.reason === "unresolved-param") {
      reason = t("views.verdict.reason.unresolved-param");
    } else if (verdict.reason === "division") {
      reason = t("views.verdict.reason.division");
    } else if (verdict.reason === "overflow") {
      reason = t("views.verdict.reason.overflow");
    } else if (verdict.reason === "not-textual") {
      reason = t("views.verdict.reason.not-textual");
    }
    return <>{t("views.verdict.function-refused", { member: verdict.member, field: verdict.field, reason })}</>;
  }
  // The two ends are literal t() calls - a ternary's computed key
  // would be invisible to the i18n extraction gate.
  if (verdict.end === "source") {
    return <>{t("views.verdict.dangling-edge.source", { member: verdict.member })}</>;
  }
  return <>{t("views.verdict.dangling-edge.target", { member: verdict.member })}</>;
}

/** Props of the ViewsPage component. */
export interface ViewsPageProps {
  readonly corpus: WorkshopCorpus;
}

/** The views page: every view of the corpus, drawn, with its verdicts. */
export function ViewsPage(props: ViewsPageProps): ReactElement {
  const { t } = useAppTranslation();
  const { counts } = props.corpus.inventory;
  const blocks: readonly ViewBlock[] = useMemo(() => {
    const space = makeSpace({ trees: props.corpus.trees });
    return viewInventoryOf({ space }).map((entry) => ({ entry, drawing: viewDrawingOf({ space, view: entry.name }) }));
  }, [props.corpus]);
  return (
    <article data-testid="views-page" className="views">
      <h1>{t("views.title")}</h1>
      <p className="views__intro">{t("views.intro")}</p>
      <p data-testid="views-rendered">{t("views.rendered")}</p>
      {blocks.map(({ entry, drawing }) => {
        if (drawing === null) {
          return null;
        }
        const bounds = boundsOf({ nodes: drawing.nodes });
        return (
          <section key={entry.name} className="views__view">
            <h2>{entry.name}</h2>
            <p className="views__view-counts">
              {t("views.view.counts", { nodes: drawing.nodes.length, edges: drawing.edges.length, verdicts: drawing.verdicts.length })}
            </p>
            {drawing.nodes.length === 0 && drawing.edges.length === 0 ? null : (
              <svg
                data-testid="views-drawing"
                data-view={entry.name}
                className="views__drawing"
                role="img"
                aria-label={t("views.drawing.label", { view: entry.name, nodes: drawing.nodes.length, edges: drawing.edges.length })}
                viewBox={`${bounds.minX} ${bounds.minY} ${bounds.width} ${bounds.height}`}
              >
                <defs>
                  <marker id={ARROW_MARKER_ID} viewBox={ARROW_VIEWBOX} refX={ARROW_REF_X} refY={ARROW_REF_Y} markerWidth={ARROW_MARKER_SIZE} markerHeight={ARROW_MARKER_SIZE} markerUnits="userSpaceOnUse" orient="auto">
                    <path d={ARROW_PATH} className="views__arrow" />
                  </marker>
                </defs>
                {drawing.edges.map((edge) => (
                  <EdgeShape key={`${edge.container}-${edge.key}`} edge={edge} />
                ))}
                {drawing.nodes.map((node) => (
                  <NodeShape key={`${node.container}-${node.key}`} node={node} />
                ))}
              </svg>
            )}
            {drawing.verdicts.length === 0 ? null : (
              <ul className="views__verdicts" data-testid="views-verdicts">
                {drawing.verdicts.map((verdict, index) => (
                  <li key={index}>
                    <VerdictText verdict={verdict} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
      <p data-testid="views-counts" className="views__counts">
        {t("views.counts", { layers: counts.layers, families: counts.families, generations: counts.generations })}
      </p>
      <nav className="views__links" aria-label={t("menu.label")}>
        <a href="/hierarchy">{t("menu.hierarchy")}</a>
        <a href="/formalisms">{t("menu.formalisms")}</a>
      </nav>
    </article>
  );
}
