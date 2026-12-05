import type { ReactElement } from "react";
import { BRAND_NAME } from "../models/brand.ts";
import { RELOAD_ACTION_CODE } from "../models/errors.ts";
import type { AppErrorCode } from "../models/errors.ts";

// Fallback UI of the ErrorBoundary (issue 09): an alert region with the
// brand heading, the stable error code (localized by issue 04), and a
// reload action. No pre-rendered message: the code is the copy until
// the i18n layer lands.

/** Props of the ErrorFallback component. */
export interface ErrorFallbackProps {
  readonly code: AppErrorCode;
}

/** Reloads the page, the only recovery of a broken render tree. */
function reloadPage(): void {
  window.location.reload();
}

/** The fallback rendered when a child throws during render. */
export function ErrorFallback(props: ErrorFallbackProps): ReactElement {
  return (
    <div className="error-fallback" role="alert">
      <h1>{BRAND_NAME}</h1>
      <p>
        <code data-error-code={props.code}>{props.code}</code>
      </p>
      <button type="button" onClick={reloadPage}>
        {RELOAD_ACTION_CODE}
      </button>
    </div>
  );
}
