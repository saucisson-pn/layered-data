import type { JsonValue } from "../../src/domain/json.ts";
import { ok } from "../../src/domain/result.ts";
import type {
  StateStore,
  StoreKey,
  StoreNamespace,
  StoreRecord,
  StoreResult,
} from "../../src/application/store.ts";

/**
 * The in-memory StateStore (issue 02): the permanent local-dev
 * fallback. Every record lives in a Map keyed by namespace then key;
 * revisions increment monotonically per record.
 */
export class MemoryStore implements StateStore {
  private readonly records = new Map<StoreNamespace, Map<StoreKey, StoreRecord>>();

  read(args: { namespace: StoreNamespace; key: StoreKey }): StoreResult<StoreRecord | null> {
    const bucket = this.records.get(args.namespace);
    if (bucket === undefined) return ok(null);
    return ok(bucket.get(args.key) ?? null);
  }

  write(args: {
    namespace: StoreNamespace;
    key: StoreKey;
    value: JsonValue;
  }): StoreResult<StoreRecord> {
    let bucket = this.records.get(args.namespace);
    if (bucket === undefined) {
      bucket = new Map();
      this.records.set(args.namespace, bucket);
    }
    const previous = bucket.get(args.key);
    const record: StoreRecord = {
      namespace: args.namespace,
      key: args.key,
      value: args.value,
      revision: previous === undefined ? 1 : previous.revision + 1,
    };
    bucket.set(args.key, record);
    return ok(record);
  }

  remove(args: { namespace: StoreNamespace; key: StoreKey }): StoreResult<boolean> {
    const bucket = this.records.get(args.namespace);
    if (bucket === undefined) return ok(false);
    return ok(bucket.delete(args.key));
  }

  list(args: { namespace: StoreNamespace }): StoreResult<StoreRecord[]> {
    const bucket = this.records.get(args.namespace);
    if (bucket === undefined) return ok([]);
    return ok([...bucket.values()]);
  }
}
