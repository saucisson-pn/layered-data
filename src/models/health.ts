// Domain model of the server health endpoint payload. The domain layer
// imports nothing from the application: no React, no Node, no services.

/** Kind of state store wired in the composition root. */
export type StoreKind = "memory" | "postgresql";

// Stable machine code of a health failure. A closed union of codes,
// never a pre-rendered message: user-facing text is resolved from the
// code by the i18n layer of issue 04.
export type HealthErrorCode = "probe-failed" | "bad-payload";

export type HealthStatus =
  | { readonly status: "ok"; readonly store: StoreKind }
  | { readonly status: "error"; readonly code: HealthErrorCode };

const HEALTH_ERROR_CODES: readonly string[] = ["probe-failed", "bad-payload"];

/**
 * Type guard narrowing an unknown payload to HealthStatus. The error
 * variant carries a HealthErrorCode, not a bare message string.
 */
export function isHealthStatus(payload: unknown): payload is HealthStatus {
  if (typeof payload !== "object" || payload === null) {
    return false;
  }
  const record = payload as Record<string, unknown>;
  if (record.status === "ok") {
    return record.store === "memory" || record.store === "postgresql";
  }
  if (record.status === "error") {
    return typeof record.code === "string" && HEALTH_ERROR_CODES.includes(record.code);
  }
  return false;
}
