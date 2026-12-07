import type { ReactElement } from "react";
import { BRAND_NAME } from "../../models/brand.ts";

// The landing shell page (issue 09): a real h1 carrying the brand name
// - the top-level heading of the page, as on every other page.

/** The landing page of the app shell. */
export function LandingPage(): ReactElement {
  return (
    <article data-testid="landing-page">
      <h1>{BRAND_NAME}</h1>
    </article>
  );
}
