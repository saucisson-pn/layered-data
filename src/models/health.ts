// Domain model of the server health endpoint payload. The domain layer
// imports nothing from the application: no React, no Node, no services.

export type StoreKind = "memory" | "postgresql";

export type HealthStatus =
  | { readonly status: "ok"; readonly store: StoreKind }
  | { readonly status: "error"; readonly message: string };

export function isHealthStatus(payload: unknown): payload is HealthStatus {
  if (typeof payload !== "object" || payload === null) {
    return false;
  }
  const record = payload as Record<string, unknown>;
  if (record.status === "ok") {
    return record.store === "memory" || record.store === "postgresql";
  }
  if (record.status === "error") {
    return typeof record.message === "string";
  }
  return false;
}
