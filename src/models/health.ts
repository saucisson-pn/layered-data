// Domain model of the server health endpoint payload. The domain layer
// imports nothing from the application: no React, no Node, no services.

/** Kind of state store wired in the composition root. */
export type StoreKind = "memory" | "postgresql";

/** The closed set of store kinds, single-sourced. */
export const STORE_KINDS: readonly StoreKind[] = ["memory", "postgresql"];

// Stable machine code of a health failure. A closed union of codes,
// never a pre-rendered message: user-facing text is resolved from the
// code by the i18n layer of issue 04.
export type HealthErrorCode = "probe-failed" | "bad-payload";

/** The closed set of health error codes, single-sourced. */
export const HEALTH_ERROR_CODES: readonly HealthErrorCode[] = ["probe-failed", "bad-payload"];

/** The code the shell reports when the probe itself fails. */
export const PROBE_FAILED_CODE: HealthErrorCode = "probe-failed";

export type HealthStatus =
  | { readonly status: "ok"; readonly store: StoreKind }
  | { readonly status: "error"; readonly code: HealthErrorCode };

/**
 * Type guard narrowing an unknown payload to HealthStatus. The error
 * variant carries a HealthErrorCode, not a bare message string.
 */
export function isHealthStatus(payload: unknown): payload is HealthStatus {
  if (typeof payload !== "object" || payload === null) {
    return false;
  }
  // Justification: typeof narrows to object; the cast only restates the
  // index-signature shape for property access.
  const record = payload as Record<string, unknown>;
  if (record.status === "ok") {
    // Justification: includes() on the closed set narrows the string to StoreKind.
    return typeof record.store === "string" && STORE_KINDS.includes(record.store as StoreKind);
  }
  if (record.status === "error") {
    // Justification: includes() on the closed set narrows the string to HealthErrorCode.
    return typeof record.code === "string" && HEALTH_ERROR_CODES.includes(record.code as HealthErrorCode);
  }
  return false;
}
