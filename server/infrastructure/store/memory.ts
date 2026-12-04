import type { JsonValue } from "../../models/json.ts";
import type { StoreKey } from "../../models/store.ts";
import type { StateStore } from "../../services/ports.ts";

// Permanent local-dev fallback of the store contract: process-local,
// lost on restart, never used when a durable store is configured.
// The PostgreSQL implementation of issue 06 runs the same contract
// suite (harnesses/store/contract.ts).
export function createMemoryStore(): StateStore {
  const data = new Map<StoreKey, JsonValue>();
  return {
    kind: "memory",
    get(key: StoreKey): JsonValue | undefined {
      return data.get(key);
    },
    set(key: StoreKey, value: JsonValue): void {
      data.set(key, value);
    },
    delete(key: StoreKey): boolean {
      return data.delete(key);
    },
    keys(namespace: string): StoreKey[] {
      const prefix = `${namespace}/`;
      return [...data.keys()].filter((key) => key.startsWith(prefix)).sort();
    },
  };
}
