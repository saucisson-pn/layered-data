import type { ReactElement } from "react";
import { BRAND_NAME } from "../../models/brand.ts";
import { NOT_FOUND_CODE } from "../../models/layout.ts";

// The NotFound page (issue 09): rendered inside the common page shell,
// so it carries the common background like every other page. The h1 is
// the HTTP status code; the home link is labeled with the brand name.

/** The 404 page of the app shell. */
export function NotFoundPage(): ReactElement {
  return (
    <article data-testid="not-found-page">
      <h1>{NOT_FOUND_CODE}</h1>
      <p>
        <a href="/">{BRAND_NAME}</a>
      </p>
    </article>
  );
}
