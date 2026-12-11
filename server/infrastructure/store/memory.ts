import type { JsonValue } from "../../models/json.ts";
import { NAMESPACE_SEPARATOR } from "../../models/store.ts";
import type { StoreKey, StoreNamespace } from "../../models/store.ts";
import type { CounterEntry, StateStore } from "../../services/ports.ts";

// Permanent local-dev fallback of the store contract: process-local,
// lost on restart, never used when a durable store is configured.
// The PostgreSQL implementation of issue 06 runs the same contract
// suite (harnesses/store/contract.ts).

/** Creates the in-memory StateStore implementation. */
export function createMemoryStore(): StateStore {
  const data = new Map<StoreKey, JsonValue>();
  return {
    kind: "memory",
    get(key: StoreKey): Promise<JsonValue | undefined> {
      return Promise.resolve(data.get(key));
    },
    set(entry: { readonly key: StoreKey; readonly value: JsonValue }): Promise<void> {
      data.set(entry.key, entry.value);
      return Promise.resolve();
    },
    setIfAbsent(entry: { readonly key: StoreKey; readonly value: JsonValue }): Promise<boolean> {
      if (data.has(entry.key)) {
        return Promise.resolve(false);
      }
      data.set(entry.key, entry.value);
      return Promise.resolve(true);
    },
    increment(entry: CounterEntry): Promise<number> {
      const current = data.get(entry.key);
      if (current === undefined) {
        data.set(entry.key, entry.delta);
        return Promise.resolve(entry.delta);
      }
      if (typeof current !== "number") {
        return Promise.reject(new Error(`corrupt counter value for key ${entry.key}`));
      }
      const next = current + entry.delta;
      data.set(entry.key, next);
      return Promise.resolve(next);
    },
    delete(key: StoreKey): Promise<boolean> {
      return Promise.resolve(data.delete(key));
    },
    keys(namespace: StoreNamespace): Promise<StoreKey[]> {
      const prefix = `${namespace}${NAMESPACE_SEPARATOR}`;
      return Promise.resolve([...data.keys()].filter((key) => key.startsWith(prefix)).sort());
    },
  };
}
