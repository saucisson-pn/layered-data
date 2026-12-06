import type { ReactElement } from "react";
import { BRAND_NAME } from "../models/brand.ts";
import type { AppErrorCode } from "../models/errors.ts";
import { useAppTranslation } from "./i18n.ts";

// Fallback UI of the ErrorBoundary (issue 09): an alert region with the
// brand heading, the stable error code in a data attribute, and a
// reload action whose label resolves through the i18n layer.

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
  const { t } = useAppTranslation();
  return (
    <div className="error-fallback" role="alert">
      <h1>{BRAND_NAME}</h1>
      <p>
        <code data-error-code={props.code}>{props.code}</code>
      </p>
      <button type="button" onClick={reloadPage}>
        {t("error-boundary.reload")}
      </button>
    </div>
  );
}
