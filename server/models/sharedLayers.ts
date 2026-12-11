import { isLayerName } from "./layers.ts";
import type { LayerName } from "./layers.ts";
import { InvalidSharedLayerRecordError } from "./errors.ts";
import type { JsonValue } from "./json.ts";
import { NAMESPACE_SEPARATOR, storeKey, storeNamespaceOf } from "./store.ts";
import type { StoreKey, StoreNamespace } from "./store.ts";
import { storeSlug } from "./users.ts";

// The shared-layer record contract (issue 29): one published layer of
// the shared store as a versioned record of the one StateStore, the
// same audit rule as every server-side state (issue 06). A published
// layer is one layer's complete source block (the unit of writing,
// corpus.ts), claimed under its own name by the account that first
// wrote it - the ownership record of issue 27 is the claim of record,
// this contract is the content. Wire field names are snake_case
// (engineering-rules N8.4); an unknown schema_version is rejected
// loudly on read (engineering-rules F5), never coerced. The name
// grammar itself is judged at this contract's parse boundary
// (isLayerName), the source grammar at the staging protocol.

/** The schema version this contract writes; unknown versions are rejected on read. */
export const SHARED_LAYER_SCHEMA_VERSION = 1;

/** The state-store namespace holding one record per published layer, keyed by layer-name slug. */
export const SHARED_LAYERS_NAMESPACE: StoreNamespace = storeNamespaceOf("layers");

/** The stored shared-layer record: one published layer's source and its author. */
export interface SharedLayerRecord {
  readonly schemaVersion: typeof SHARED_LAYER_SCHEMA_VERSION;
  readonly name: LayerName;
  readonly ownerSubject: string;
  readonly source: string;
  readonly updatedAt: string;
}

// The ISO 8601 shape Date.toISOString emits, the same pattern the
// verdict contract validates; restated here so the typed error belongs
// to this contract, not to dailyReview's.
const ISO_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** Fields of the reject funnel (one typed contract error). */
interface RejectOptions {
  readonly payload: unknown;
  readonly violation: string;
}

/** Throws the typed shared-layer-contract error; every validator funnels through here. */
function rejectSharedLayer(options: RejectOptions): never {
  throw new InvalidSharedLayerRecordError({ payload: options.payload, violation: options.violation });
}

/** Fields of one object-field read on an untrusted payload. */
interface ReadFieldOptions {
  readonly record: Record<string, unknown>;
  readonly field: string;
}

function readField(options: ReadFieldOptions): unknown {
  return options.record[options.field];
}

/**
 * Validates a stored JSON value into a SharedLayerRecord, throwing
 * InvalidSharedLayerRecordError on an unknown schema_version or any
 * violated field rule.
 */
export function parseSharedLayerRecord(value: JsonValue): SharedLayerRecord {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    rejectSharedLayer({ payload: value, violation: "record must be a JSON object" });
  }
  // Justification: typeof and the null/array checks narrow to a record.
  const record = value as Record<string, unknown>;
  const schemaVersion = readField({ record, field: "schema_version" });
  if (schemaVersion !== SHARED_LAYER_SCHEMA_VERSION) {
    rejectSharedLayer({ payload: value, violation: `unsupported schema_version: ${JSON.stringify(schemaVersion)}` });
  }
  const name = readField({ record, field: "name" });
  if (typeof name !== "string" || !isLayerName(name)) {
    rejectSharedLayer({ payload: value, violation: "name must be a layer name the grammar can write" });
  }
  const ownerSubject = readField({ record, field: "owner_subject" });
  if (typeof ownerSubject !== "string" || ownerSubject.trim() === "") {
    rejectSharedLayer({ payload: value, violation: "owner_subject must be a non-empty string" });
  }
  const source = readField({ record, field: "source" });
  if (typeof source !== "string" || source.trim() === "") {
    rejectSharedLayer({ payload: value, violation: "source must be a non-empty string" });
  }
  const updatedAt = readField({ record, field: "updated_at" });
  if (
    typeof updatedAt !== "string" ||
    !ISO_TIMESTAMP_PATTERN.test(updatedAt) ||
    Number.isNaN(Date.parse(updatedAt))
  ) {
    rejectSharedLayer({ payload: value, violation: "updated_at must be an ISO 8601 UTC timestamp" });
  }
  return {
    schemaVersion: SHARED_LAYER_SCHEMA_VERSION,
    name,
    ownerSubject,
    source,
    updatedAt,
  };
}

/** Fields of buildSharedLayerRecord. */
export interface BuildSharedLayerRecordOptions {
  readonly name: LayerName;
  readonly ownerSubject: string;
  readonly source: string;
  readonly updatedAt: string;
}

/**
 * Stamps and validates one shared-layer record. Validation goes
 * through parseSharedLayerRecord, so a malformed field is rejected at
 * build time, never written to the store.
 */
export function buildSharedLayerRecord(options: BuildSharedLayerRecordOptions): SharedLayerRecord {
  return parseSharedLayerRecord({
    schema_version: SHARED_LAYER_SCHEMA_VERSION,
    name: options.name,
    owner_subject: options.ownerSubject,
    source: options.source,
    updated_at: options.updatedAt,
  });
}

/** Serializes a shared-layer record to its wire JSON shape. */
export function sharedLayerToJson(record: SharedLayerRecord): JsonValue {
  return {
    schema_version: record.schemaVersion,
    name: record.name,
    owner_subject: record.ownerSubject,
    source: record.source,
    updated_at: record.updatedAt,
  };
}

/** The state-store key of one published layer's record. */
export function sharedLayerStoreKey(layerName: LayerName): StoreKey {
  return storeKey(`${SHARED_LAYERS_NAMESPACE}${NAMESPACE_SEPARATOR}${storeSlug(layerName)}`);
}
