import type { ReactElement } from "react";
import { LOADING_CODE } from "../models/layout.ts";

// The loading state of the shell (issue 09): a spinner announced
// through a role=status live region with a stable code, shown while the
// first async operation (the health probe) is pending.

/** The loading indicator of the app shell. */
export function LoadingState(): ReactElement {
  return (
    <div className="loading-state" role="status" data-testid="loading-state">
      <span className="loading-state__spinner" aria-hidden="true" />
      <code data-loading-code={LOADING_CODE}>{LOADING_CODE}</code>
    </div>
  );
}
