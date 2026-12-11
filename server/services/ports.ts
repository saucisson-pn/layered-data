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

/** Entry of StateStore.increment: the counter key and the added delta. */
export interface CounterEntry {
  readonly key: StoreKey;
  readonly delta: number;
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
  /**
   * Atomically adds delta to the numeric value at key, writing delta
   * when the key is absent, and returns the new value. Rate-limit
   * counters (issue 25) rely on this instead of a read-modify-write,
   * which races across awaits. The stored value must be a number;
   * anything else fails loudly, it is never coerced.
   */
  increment(entry: CounterEntry): Promise<number>;
  delete(key: StoreKey): Promise<boolean>;
  keys(namespace: StoreNamespace): Promise<StoreKey[]>;
}
