import type { ReactElement } from "react";
import { BRAND_NAME } from "../../models/brand.ts";
import type { WorkshopCorpus } from "../../infrastructure/corpus.ts";
import { useAppTranslation } from "../i18n.ts";

// The landing page (item 38): a real h1 carrying the brand name - the
// top-level heading of the page, as on every other page - the site's
// one-sentence pitch, the four doors of the public zone (Discover,
// Formalisms, Views, Install) as real links, and the corpus's
// measured counts. The counts come from the build-time corpus
// (original #202's landing: measured locally, never from the API),
// so the page emits no authenticated request.

/** Props of the LandingPage component. */
export interface LandingPageProps {
  readonly corpus: WorkshopCorpus;
}

/** The landing page of the app shell. */
export function LandingPage(props: LandingPageProps): ReactElement {
  const { t } = useAppTranslation();
  const { counts } = props.corpus.inventory;
  return (
    <article data-testid="landing-page" className="landing">
      <h1>{BRAND_NAME}</h1>
      <p className="landing__tagline">{t("landing.tagline")}</p>
      <p className="landing__counts" data-testid="landing-counts">
        {t("landing.counts", { layers: counts.layers, families: counts.families, generations: counts.generations })}
      </p>
      <nav className="landing__actions" aria-label={t("menu.label")}>
        <a className="landing__action" href="/hierarchy">
          {t("landing.discover")}
        </a>
        <a className="landing__action" href="/formalisms">
          {t("menu.formalisms")}
        </a>
        <a className="landing__action" href="/views">
          {t("menu.views")}
        </a>
        <a className="landing__action" href="/install">
          {t("menu.install")}
        </a>
      </nav>
    </article>
  );
}
