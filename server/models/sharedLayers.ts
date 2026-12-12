import { isUserFormalismName, userFormalismName } from "../../src/domain/formalismNames.ts";
import type { FormalismName } from "../../src/domain/formalismNames.ts";
import { isLayerName } from "./layers.ts";
import { InvalidSharedLayerRecordError } from "./errors.ts";
import type { JsonValue } from "./json.ts";
import { NAMESPACE_SEPARATOR, storeKey, storeNamespaceOf } from "./store.ts";
import type { StoreKey, StoreNamespace } from "./store.ts";
import { storeSlug, subjectNamespace } from "./users.ts";

// The shared-layer record contract (issues 29, 30 and 31): one
// published formalism of the shared store as a versioned record of
// the one StateStore, the same audit rule as every server-side state
// (issue 06). A formalism is one owned, named entity (ADR-0106): its
// name is the full @owner/name of its claim, its owner is the account
// that first wrote it - the ownership record of issue 27 is the claim
// of record, this contract is the content. Every formalism carries a
// status, and the only status this milestone knows is draft: a
// published record is a draft until the workshop's freeze assigns it
// a version (rebuild items 32 to 37). Every formalism carries a
// visibility (issue 31, ADR-0107 draft): a draft is born private, and
// only its owner can move it to public - the cross-user read rules of
// the shared store judge this field, a private formalism of another
// account reads as absent. Wire field names are snake_case
// (engineering-rules N8.4); an unknown schema_version is rejected
// loudly on read (engineering-rules F5), never coerced. Version 1
// records (the pre-status shape of issue 29) and version 2 records
// (the pre-visibility shape of issue 30) are known and read as
// private drafts - the visibility was always coming, and private is
// the only state those records could have been read in; writes stamp
// version 3.

/** The schema version this contract writes; earlier known versions are read, unknown ones rejected. */
export const SHARED_LAYER_SCHEMA_VERSION = 3;

/** The schema versions this contract reads; versions 1 and 2 are the pre-visibility shapes, always private. */
const READABLE_SCHEMA_VERSIONS: readonly number[] = [1, 2, 3];

/** The statuses a formalism record can carry: a draft is the owner's
 * living working copy, a frozen record is the freeze's read-only
 * snapshot of its last certified version (issue 36, original #155) -
 * the fork reopens a frozen record as the working copy of its next
 * version. The value space grew inside schema version 3 (issue 36):
 * every record version 3 ever wrote stays valid, the shape is
 * unchanged, only the closed set of the status field gained its
 * second member. */
export type FormalismStatus = "draft" | "frozen";

/**
 * The visibility of one formalism record (issue 31, ADR-0107 draft):
 * a private formalism is readable by its owner alone; a public
 * formalism is readable by any authenticated account, never writable
 * by anyone but its owner.
 */
export type FormalismVisibility = "private" | "public";

/** The state-store namespace holding one record per published formalism, keyed by formalism-name slug. */
export const SHARED_LAYERS_NAMESPACE: StoreNamespace = storeNamespaceOf("layers");

/** The stored shared-layer record: one published formalism's source, author, status and visibility. */
export interface SharedLayerRecord {
  readonly schemaVersion: typeof SHARED_LAYER_SCHEMA_VERSION;
  readonly name: FormalismName;
  readonly ownerSubject: string;
  readonly status: FormalismStatus;
  readonly visibility: FormalismVisibility;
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
 * Upgrades a version 1 record (the pre-status shape of issue 29) to
 * the current contract: the bare name is namespaced under the owner's
 * own namespace (the write door of issue 30 derives it the same way),
 * the record is a draft - the only status it could have carried - and
 * it is private - the only visibility it could have been read in.
 */
export function upgradeSharedLayerRecordV1(record: {
  readonly name: string;
  readonly ownerSubject: string;
  readonly source: string;
  readonly updatedAt: string;
}): SharedLayerRecord {
  // Justification: the v1 name passed isLayerName, so it is one grammar-writable segment.
  const name = userFormalismName({ owner: subjectNamespace(record.ownerSubject), layer: record.name });
  return {
    schemaVersion: SHARED_LAYER_SCHEMA_VERSION,
    name,
    ownerSubject: record.ownerSubject,
    status: "draft",
    visibility: "private",
    source: record.source,
    updatedAt: record.updatedAt,
  };
}

/**
 * Validates a stored JSON value into a SharedLayerRecord, throwing
 * InvalidSharedLayerRecordError on an unknown schema_version or any
 * violated field rule. A version 1 record (the pre-status shape of
 * issue 29) is upgraded to the current contract and reads as a draft.
 */
export function parseSharedLayerRecord(value: JsonValue): SharedLayerRecord {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    rejectSharedLayer({ payload: value, violation: "record must be a JSON object" });
  }
  // Justification: typeof and the null/array checks narrow to a record.
  const record = value as Record<string, unknown>;
  const schemaVersion = readField({ record, field: "schema_version" });
  if (typeof schemaVersion !== "number" || !READABLE_SCHEMA_VERSIONS.includes(schemaVersion)) {
    rejectSharedLayer({ payload: value, violation: `unsupported schema_version: ${JSON.stringify(schemaVersion)}` });
  }
  const name = readField({ record, field: "name" });
  // A version 1 record (the pre-status shape of issue 29) carried a bare layer name; version 2 requires the full @owner/name.
  if (typeof name !== "string" || (schemaVersion === 1 ? !isLayerName(name) : !isUserFormalismName(name))) {
    rejectSharedLayer({
      payload: value,
      violation: schemaVersion === 1 ? "name must be a layer name the grammar can write" : "name must be a user formalism name (@owner/name) the grammar can write",
    });
  }
  const v1Name = schemaVersion === 1 ? (name as string) : null;
  const ownerSubject = readField({ record, field: "owner_subject" });
  if (typeof ownerSubject !== "string" || ownerSubject.trim() === "") {
    rejectSharedLayer({ payload: value, violation: "owner_subject must be a non-empty string" });
  }
  const statusField = schemaVersion === 1 ? "draft" : readField({ record, field: "status" });
  let status: FormalismStatus;
  if (statusField === "draft" || statusField === "frozen") {
    status = statusField;
  } else {
    rejectSharedLayer({ payload: value, violation: `unsupported status: ${JSON.stringify(statusField)}` });
  }
  // A version 1 record (the pre-status shape) and a version 2 record
  // (the pre-visibility shape of issue 30) carry no visibility field:
  // both read as private, the only visibility they could have been
  // read in (ADR-0107 draft); version 3 requires the field.
  const visibilityField = schemaVersion === 3 ? readField({ record, field: "visibility" }) : "private";
  let visibility: FormalismVisibility;
  if (visibilityField === "private" || visibilityField === "public") {
    visibility = visibilityField;
  } else {
    rejectSharedLayer({ payload: value, violation: `unsupported visibility: ${JSON.stringify(visibilityField)}` });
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
  if (v1Name !== null) {
    // Justification: every v1 field passed its check above; the upgrade namespaces the bare name under the owner's own namespace.
    return upgradeSharedLayerRecordV1({ name: v1Name, ownerSubject, source: source as string, updatedAt: updatedAt as string });
  }
  return {
    schemaVersion: SHARED_LAYER_SCHEMA_VERSION,
    // Justification: the version-2 guard above rejected any name failing isUserFormalismName, so the cast restates the narrowed brand.
    name: name as FormalismName,
    ownerSubject,
    status,
    visibility,
    source,
    updatedAt,
  };
}

/** Fields of buildSharedLayerRecord. */
export interface BuildSharedLayerRecordOptions {
  readonly name: FormalismName;
  readonly ownerSubject: string;
  readonly source: string;
  readonly updatedAt: string;
  /** The visibility the new record carries; a fresh publication is born private (ADR-0107 draft). */
  readonly visibility: FormalismVisibility;
}

/**
 * Stamps and validates one shared-layer record, always as a draft:
 * the freeze of M6 (rebuild items 32 to 37) is what moves a
 * formalism out of the draft status, never a write. The visibility is
 * the caller's explicit choice - the publish act passes private for a
 * fresh claim and the owned record's current visibility for a
 * replacement, so an edit never silently un-shares a formalism.
 * Validation goes through parseSharedLayerRecord, so a malformed
 * field is rejected at build time, never written to the store.
 */
export function buildSharedLayerRecord(options: BuildSharedLayerRecordOptions): SharedLayerRecord {
  return parseSharedLayerRecord({
    schema_version: SHARED_LAYER_SCHEMA_VERSION,
    name: options.name,
    owner_subject: options.ownerSubject,
    status: "draft",
    visibility: options.visibility,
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
    status: record.status,
    visibility: record.visibility,
    source: record.source,
    updated_at: record.updatedAt,
  };
}

/** Fields of one cross-user read of a shared-layer record (issue 31). */
export interface SharedLayerReadOptions {
  /** The record being served. */
  readonly record: SharedLayerRecord;
  /** The authenticated subject asking; the owner reads any visibility, a stranger only public. */
  readonly readerSubject: string;
}

/**
 * Whether one formalism record is readable by the given subject
 * (issue 31, ADR-0107 draft): the owner reads their formalisms at any
 * visibility, every other account reads the public ones alone.
 */
export function isSharedLayerReadable(options: SharedLayerReadOptions): boolean {
  return options.record.visibility === "public" || options.record.ownerSubject === options.readerSubject;
}

/**
 * Serializes a shared-layer record to its cross-user wire shape
 * (issue 31): the name, the status, the visibility, the source and the
 * update instant - never the owner subject, which embeds the
 * access-code hash of a code account and is the owner's private
 * data. The owner namespace travels inside the name.
 */
export function sharedLayerWireToJson(record: SharedLayerRecord): JsonValue {
  return {
    schema_version: record.schemaVersion,
    name: record.name,
    status: record.status,
    visibility: record.visibility,
    source: record.source,
    updated_at: record.updatedAt,
  };
}

/** The state-store key of one published formalism's record. */
export function sharedLayerStoreKey(formalismName: FormalismName): StoreKey {
  return storeKey(`${SHARED_LAYERS_NAMESPACE}${NAMESPACE_SEPARATOR}${storeSlug(formalismName)}`);
}
