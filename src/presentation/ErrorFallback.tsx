import type { ReactElement } from "react";
import type { AppErrorCode } from "../models/errors.ts";
import { useAppTranslation } from "./i18n.ts";

// Fallback UI of the ErrorBoundary (issue 09): an alert region with the
// stable error code as its heading and in a data attribute, and a
// reload action whose label resolves through the i18n layer. The
// common error shape of ADR-0110 (item 46): a code as the heading,
// the code in a data attribute, exactly one recovery action - the
// same contract the 404 page holds.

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
    <div className="error-fallback error-page" role="alert">
      <h1>{props.code}</h1>
      <p>
        <code data-error-code={props.code}>{props.code}</code>
      </p>
      <button type="button" onClick={reloadPage}>
        {t("error-boundary.reload")}
      </button>
    </div>
  );
}
