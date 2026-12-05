// Stable error codes of the app shell (issue 09): a closed union of
// codes, never a pre-rendered message. User-facing text is resolved
// from the code by the i18n layer of issue 04.

/** Error codes of the app shell. */
export type AppErrorCode = "render-error";

/** The closed set of app-shell error codes, single-sourced. */
export const APP_ERROR_CODES: readonly AppErrorCode[] = ["render-error"];

/** The code of an uncaught render error caught by the ErrorBoundary. */
export const RENDER_ERROR_CODE: AppErrorCode = "render-error";

/** The stable code of the boundary fallback's reload action. */
export const RELOAD_ACTION_CODE = "error-boundary.reload";

/** State of the ErrorBoundary: clean, or failed with its stable code. */
export type BoundaryState = { readonly failed: false } | { readonly failed: true; readonly code: AppErrorCode };

/** The initial boundary state: clean. */
export function initialBoundaryState(): BoundaryState {
  return { failed: false };
}

/**
 * Derives the failed boundary state from a caught error. The code is
 * stable; the error itself is preserved by the caller as the log cause.
 */
export function boundaryStateFromError(error: unknown): BoundaryState {
  void error;
  return { failed: true, code: RENDER_ERROR_CODE };
}
