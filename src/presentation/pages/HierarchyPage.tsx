import { useMemo, useState } from "react";
import type { ReactElement } from "react";
import { asLayerName } from "../../domain/identifiers.ts";
import type { LayerName } from "../../domain/identifiers.ts";
import { PAGE_CONTAINER_MAX_WIDTH_PX, PAGE_CONTAINER_PADDING_PX } from "../../models/layout.ts";
import type { WorkshopCorpus } from "../../infrastructure/corpus.ts";
import { RefinementGraph } from "../RefinementGraph.tsx";
import { useAppTranslation } from "../i18n.ts";

// The hierarchy page (item 38, original #202, #214, #231, #235, #360):
// the complete refinement graph of the corpus, given a whole page.
// The rendering is the shared RefinementGraph (original #217); the
// page adds the search, the family chips (the principal-parent
// grouping, original #231 - one chip fades the rest, nothing is
// hidden), the measured counts and the legend of the two edge kinds.
// The graph fits the page width - levels wrap, no horizontal
// scrolling (original #202) - and the viewpoints section of the
// original is not rebuilt: the original removed it.

/** The graph's width budget: the page container minus its padding. */
const GRAPH_WIDTH_PX = PAGE_CONTAINER_MAX_WIDTH_PX - PAGE_CONTAINER_PADDING_PX;

/** The legend swatch's view box. */
const LEGEND_SWATCH_VIEWBOX = "0 0 24 4";

/** The legend swatch's midline. */
const LEGEND_SWATCH_MIDLINE = { x1: 0, y1: 2, x2: 24, y2: 2 } as const;

/** Props of the HierarchyPage component. */
export interface HierarchyPageProps {
  readonly corpus: WorkshopCorpus;
}

/** The hierarchy page: the corpus's complete refinement graph. */
export function HierarchyPage(props: HierarchyPageProps): ReactElement {
  const { t } = useAppTranslation();
  const [search, setSearch] = useState("");
  const [activeFamily, setActiveFamily] = useState<LayerName | null>(null);
  const familyMembers = useMemo(() => {
    const members: Record<LayerName, readonly LayerName[]> = {};
    for (const family of props.corpus.inventory.families) {
      members[asLayerName(family.name)] = family.members.map(asLayerName);
    }
    return members;
  }, [props.corpus.inventory.families]);
  const { counts } = props.corpus.inventory;
  return (
    <article data-testid="hierarchy-page" className="hierarchy">
      <h1>{t("hierarchy.title")}</h1>
      <div className="hierarchy__toolbar">
        <input
          className="hierarchy__search"
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder={t("hierarchy.search.placeholder")}
          aria-label={t("hierarchy.search.label")}
        />
        <p className="hierarchy__counts" data-testid="hierarchy-counts">
          {t("hierarchy.counts", {
            layers: counts.layers,
            refinements: counts.refinements,
            uses: counts.uses,
            generations: counts.generations,
          })}
        </p>
      </div>
      <div className="hierarchy__families" role="group" aria-label={t("hierarchy.families")}>
        {props.corpus.inventory.families.map((family) => (
          <button
            key={family.name}
            type="button"
            className="hierarchy__family-chip"
            aria-pressed={activeFamily === family.name}
            onClick={() => setActiveFamily(activeFamily === family.name ? null : asLayerName(family.name))}
          >
            {family.name}
          </button>
        ))}
      </div>
      <div className="hierarchy__graph-frame">
        <RefinementGraph
          inventory={props.corpus.inventory}
          width={GRAPH_WIDTH_PX}
          search={search}
          activeFamily={activeFamily}
          familyMembers={familyMembers}
        />
      </div>
      <p className="hierarchy__legend">
        <span className="hierarchy__legend-item">
          <svg className="hierarchy__legend-line" viewBox={LEGEND_SWATCH_VIEWBOX} aria-hidden="true">
            <line {...LEGEND_SWATCH_MIDLINE} />
          </svg>
          {t("hierarchy.legend.refines")}
        </span>
        <span className="hierarchy__legend-item">
          <svg className="hierarchy__legend-line hierarchy__legend-line--use" viewBox={LEGEND_SWATCH_VIEWBOX} aria-hidden="true">
            <line {...LEGEND_SWATCH_MIDLINE} />
          </svg>
          {t("hierarchy.legend.use")}
        </span>
      </p>
    </article>
  );
}
