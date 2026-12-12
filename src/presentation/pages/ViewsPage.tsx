import type { ReactElement } from "react";
import type { WorkshopCorpus } from "../../infrastructure/corpus.ts";
import { useAppTranslation } from "../i18n.ts";

// The views page (item 38): the door of the views - a model layer
// seen through a display look, the original's lenses. The
// interactive rendering (pick a model, pick a look, see it drawn)
// arrives with the workshop panels and the editor (items 39 and 41);
// this page tells what the views are, measures the corpus they will
// render, and links to the places the corpus is already browsable -
// truthful about what exists now, promising nothing.

/** Props of the ViewsPage component. */
export interface ViewsPageProps {
  readonly corpus: WorkshopCorpus;
}

/** The views page: a model through a look - the door, honestly. */
export function ViewsPage(props: ViewsPageProps): ReactElement {
  const { t } = useAppTranslation();
  const { counts } = props.corpus.inventory;
  return (
    <article data-testid="views-page" className="views">
      <h1>{t("views.title")}</h1>
      <p className="views__intro">{t("views.intro")}</p>
      <p className="views__later" data-testid="views-later">
        {t("views.later")}
      </p>
      <p className="views__counts" data-testid="views-counts">
        {t("views.counts", { layers: counts.layers, families: counts.families, generations: counts.generations })}
      </p>
      <nav className="views__links" aria-label={t("menu.label")}>
        <a href="/hierarchy">{t("menu.hierarchy")}</a>
        <a href="/formalisms">{t("menu.formalisms")}</a>
      </nav>
    </article>
  );
}
