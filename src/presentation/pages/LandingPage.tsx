import type { ReactElement } from "react";
import { BRAND_NAME } from "../../models/brand.ts";
import { useAppTranslation } from "../i18n.ts";

// The landing page (item 38): a real h1 carrying the brand name - the
// top-level heading of the page, as on every other page - the site's
// one-sentence pitch and the four doors of the public zone (Discover,
// Formalisms, Views, Install) as real links.

/** The landing page of the app shell. */
export function LandingPage(): ReactElement {
  const { t } = useAppTranslation();
  return (
    <article data-testid="landing-page" className="landing">
      <h1>{BRAND_NAME}</h1>
      <p className="landing__tagline">{t("landing.tagline")}</p>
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
