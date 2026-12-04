import type { JsonValue } from "../models/json.ts";
import type { StoreKey, StoreKind } from "../models/store.ts";

// The one state-store contract of the server: every server-side state
// (review verdicts from this milestone, rate-limit counters, editor
// sessions, shared layers) implements this interface forever. The
// in-memory implementation (infrastructure/store/memory.ts) is the
// permanent local-dev fallback; the PostgreSQL implementation is
// issue 06.
export interface StateStore {
  readonly kind: StoreKind;
  get(key: StoreKey): JsonValue | undefined;
  set(key: StoreKey, value: JsonValue): void;
  delete(key: StoreKey): boolean;
  keys(namespace: string): StoreKey[];
}
