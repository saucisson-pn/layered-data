import type { JsonValue } from "../models/json.ts";
import type { StoreKey, StoreKind, StoreNamespace } from "../models/store.ts";

// The one state-store contract of the server: every server-side state
// (review verdicts from this milestone, rate-limit counters, editor
// sessions, shared layers) implements this interface forever. The
// operations are asynchronous from the first commit: the PostgreSQL
// implementation (issue 06) crosses the network, so a synchronous
// contract could never host it. The in-memory implementation
// (infrastructure/store/memory.ts) is the permanent local-dev
// fallback. Multi-field operations take a single named-parameters
// object.

/** Entry written by StateStore.set. */
export interface StoreEntry {
  readonly key: StoreKey;
  readonly value: JsonValue;
}

/** The state-store contract every server-side state implements. */
export interface StateStore {
  readonly kind: StoreKind;
  get(key: StoreKey): Promise<JsonValue | undefined>;
  set(entry: StoreEntry): Promise<void>;
  /**
   * Atomically writes the entry only when the key is absent, returning
   * whether the write happened. Append-only records (review verdicts)
   * rely on this instead of a check-then-set, which races across awaits.
   */
  setIfAbsent(entry: StoreEntry): Promise<boolean>;
  delete(key: StoreKey): Promise<boolean>;
  keys(namespace: StoreNamespace): Promise<StoreKey[]>;
}
