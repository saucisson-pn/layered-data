import type { JsonValue } from "../models/json.ts";
import type { StoreKey, StoreKind, StoreNamespace } from "../models/store.ts";

// The one state-store contract of the server: every server-side state
// (review verdicts from this milestone, rate-limit counters, editor
// sessions, shared layers) implements this interface forever. The
// in-memory implementation (infrastructure/store/memory.ts) is the
// permanent local-dev fallback; the PostgreSQL implementation is
// issue 06. Multi-field operations take a single named-parameters
// object.

/** Entry written by StateStore.set. */
export interface StoreEntry {
  readonly key: StoreKey;
  readonly value: JsonValue;
}

/** The state-store contract every server-side state implements. */
export interface StateStore {
  readonly kind: StoreKind;
  get(key: StoreKey): JsonValue | undefined;
  set(entry: StoreEntry): void;
  delete(key: StoreKey): boolean;
  keys(namespace: StoreNamespace): StoreKey[];
}
