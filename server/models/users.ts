import { InvalidLayerOwnershipError, InvalidStoreKeyError, InvalidUserRecordError } from "./errors.ts";
import type { JsonValue } from "./json.ts";
import { NAMESPACE_SEPARATOR, storeKey, storeNamespaceOf } from "./store.ts";
import type { StoreKey, StoreNamespace } from "./store.ts";

// The account record contracts of the optional-accounts decision
// (issue 27, ADR-0104 draft): users and layer ownership as versioned
// records of the one StateStore, not dedicated SQL tables - the audit
// rule of issue 06 (every server-side state implements the store
// contract) is the newer rule and wins over the original ADR-0114
// schema. No record is ever created for an anonymous user: anonymous
// use stays fully local. Wire field names are snake_case, matching the
// ledger shape of engineering-rules N8.4; an unknown schema_version is
// rejected loudly at read time (engineering-rules F5), never coerced.

/** The schema version this contract writes; unknown versions are rejected on read. */
export const USER_SCHEMA_VERSION = 1;

/** The schema version of the layer-ownership contract. */
export const LAYER_OWNERSHIP_SCHEMA_VERSION = 1;

/** The closed set of account roles (admin surface born in issue 28). */
export type UserRole = "user" | "admin";

/** The state-store namespace holding one record per account, keyed by subject slug. */
export const USERS_NAMESPACE: StoreNamespace = storeNamespaceOf("users");

/** The state-store namespace holding one record per owned layer, keyed by layer-name slug. */
export const LAYER_OWNERSHIP_NAMESPACE: StoreNamespace = storeNamespaceOf("layer-owners");

// Store identifiers allow [a-z0-9-] only (models/store.ts), while OIDC
// subjects and layer names are wider strings. The slug below is an
// injective encoding into that alphabet: [a-z0-9] characters pass
// through, every other UTF-16 unit becomes "-" plus four lowercase hex
// digits, and a literal "-" is always encoded, so decoding is
// unambiguous. Distinct identifiers give distinct slugs, and
// storeSlugSource reverses the encoding exactly.

const SLUG_LITERAL_PATTERN = /^[a-z0-9]$/;
const SLUG_ESCAPE_PATTERN = /^-([0-9a-f]{4})/;

/** Encodes an arbitrary identifier into the [a-z0-9-] store alphabet, injectively. */
export function storeSlug(value: string): string {
  let slug = "";
  for (let index = 0; index < value.length; index += 1) {
    const character = value.charAt(index);
    if (SLUG_LITERAL_PATTERN.test(character)) {
      slug += character;
    } else {
      slug += `-${value.charCodeAt(index).toString(16).padStart(4, "0")}`;
    }
  }
  return slug;
}

/** Reverses storeSlug, throwing InvalidStoreKeyError on a malformed slug. */
export function storeSlugSource(slug: string): string {
  let source = "";
  let rest = slug;
  while (rest !== "") {
    const escaped = SLUG_ESCAPE_PATTERN.exec(rest);
    if (escaped !== null) {
      source += String.fromCharCode(Number.parseInt(escaped[1] ?? "", 16));
      rest = rest.slice(5);
      continue;
    }
    const character = rest.charAt(0);
    if (!SLUG_LITERAL_PATTERN.test(character)) {
      throw new InvalidStoreKeyError({ key: `${USERS_NAMESPACE}${NAMESPACE_SEPARATOR}${slug}` });
    }
    source += character;
    rest = rest.slice(1);
  }
  return source;
}

/** Fields of one object-field read on an untrusted payload. */
interface ReadFieldOptions {
  readonly record: Record<string, unknown>;
  readonly field: string;
}

function readField(options: ReadFieldOptions): unknown {
  return options.record[options.field];
}

/** The stored user record (ADR-0104): one account, bound to one OIDC subject. */
export interface UserRecord {
  readonly schemaVersion: typeof USER_SCHEMA_VERSION;
  readonly subject: string;
  readonly displayName: string;
  readonly role: UserRole;
  readonly createdAt: string;
}

/** The stored layer-ownership record: which account owns one shared layer. */
export interface LayerOwnershipRecord {
  readonly schemaVersion: typeof LAYER_OWNERSHIP_SCHEMA_VERSION;
  readonly layerName: string;
  readonly ownerSubject: string;
  readonly ownedSince: string;
}

// The ISO 8601 shape Date.toISOString emits, the same pattern the
// verdict contract validates; restated here so the typed error belongs
// to this contract, not to dailyReview's.
const ISO_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** Fields of the two reject funnels (one per typed contract error). */
interface RejectOptions {
  readonly payload: unknown;
  readonly violation: string;
}

/** Throws the typed user-contract error; every user validator funnels through here. */
function rejectUser(options: RejectOptions): never {
  throw new InvalidUserRecordError({ payload: options.payload, violation: options.violation });
}

/** Throws the typed ownership-contract error; every ownership validator funnels through here. */
function rejectOwnership(options: RejectOptions): never {
  throw new InvalidLayerOwnershipError({ payload: options.payload, violation: options.violation });
}

/** Reads the object half of an untrusted payload, rejecting non-objects. */
function objectOf(value: JsonValue, reject: (options: RejectOptions) => never): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    reject({ payload: value, violation: "record must be a JSON object" });
  }
  // Justification: typeof and the null/array checks narrow to a record.
  return value as Record<string, unknown>;
}

/** Reads one non-empty trimmed string field, rejecting everything else. */
function readNonEmptyString(
  options: { readonly record: Record<string, unknown>; readonly field: string; readonly violation: string },
  reject: (rejectOptions: RejectOptions) => never,
): string {
  const raw = readField({ record: options.record, field: options.field });
  if (typeof raw !== "string" || raw.trim() === "") {
    reject({ payload: options.record, violation: options.violation });
  }
  return raw;
}

/** Reads one ISO timestamp field, rejecting non-timestamps. */
function readTimestamp(
  options: { readonly record: Record<string, unknown>; readonly field: string; readonly violation: string },
  reject: (rejectOptions: RejectOptions) => never,
): string {
  const raw = readField({ record: options.record, field: options.field });
  if (typeof raw !== "string" || !ISO_TIMESTAMP_PATTERN.test(raw) || Number.isNaN(Date.parse(raw))) {
    reject({ payload: options.record, violation: options.violation });
  }
  return raw;
}

/**
 * Validates a stored JSON value into a UserRecord, throwing
 * InvalidUserRecordError on an unknown schema_version (loud, per
 * engineering-rules F5) or any violated field rule.
 */
export function parseUserRecord(value: JsonValue): UserRecord {
  const record = objectOf(value, rejectUser);
  const schemaVersion = readField({ record, field: "schema_version" });
  if (schemaVersion !== USER_SCHEMA_VERSION) {
    rejectUser({ payload: value, violation: `unsupported schema_version: ${JSON.stringify(schemaVersion)}` });
  }
  const role = readField({ record, field: "role" });
  if (role !== "user" && role !== "admin") {
    rejectUser({ payload: value, violation: "role must be user or admin" });
  }
  return {
    schemaVersion: USER_SCHEMA_VERSION,
    subject: readNonEmptyString(
      { record, violation: "subject must be a non-empty string", field: "subject" },
      rejectUser,
    ),
    displayName: readNonEmptyString(
      { record, violation: "display_name must be a non-empty string", field: "display_name" },
      rejectUser,
    ),
    role,
    createdAt: readTimestamp(
      { record, violation: "created_at must be an ISO 8601 UTC timestamp", field: "created_at" },
      rejectUser,
    ),
  };
}

/**
 * Validates a stored JSON value into a LayerOwnershipRecord, throwing
 * InvalidLayerOwnershipError on an unknown schema_version or any
 * violated field rule. The layer-name grammar itself is judged at the
 * door in issue 29; the record contract requires a non-empty name.
 */
export function parseLayerOwnershipRecord(value: JsonValue): LayerOwnershipRecord {
  const record = objectOf(value, rejectOwnership);
  const schemaVersion = readField({ record, field: "schema_version" });
  if (schemaVersion !== LAYER_OWNERSHIP_SCHEMA_VERSION) {
    rejectOwnership({ payload: value, violation: `unsupported schema_version: ${JSON.stringify(schemaVersion)}` });
  }
  return {
    schemaVersion: LAYER_OWNERSHIP_SCHEMA_VERSION,
    layerName: readNonEmptyString(
      { record, violation: "layer_name must be a non-empty string", field: "layer_name" },
      rejectOwnership,
    ),
    ownerSubject: readNonEmptyString(
      { record, violation: "owner_subject must be a non-empty string", field: "owner_subject" },
      rejectOwnership,
    ),
    ownedSince: readTimestamp(
      { record, violation: "owned_since must be an ISO 8601 UTC timestamp", field: "owned_since" },
      rejectOwnership,
    ),
  };
}

/** Fields of buildUserRecord. */
export interface BuildUserRecordOptions {
  readonly subject: string;
  readonly displayName: string;
  readonly role: UserRole;
  readonly createdAt: string;
}

/**
 * Stamps and validates one user record. Validation goes through
 * parseUserRecord, so a malformed field is rejected at build time,
 * never written to the store.
 */
export function buildUserRecord(options: BuildUserRecordOptions): UserRecord {
  return parseUserRecord({
    schema_version: USER_SCHEMA_VERSION,
    subject: options.subject,
    display_name: options.displayName,
    role: options.role,
    created_at: options.createdAt,
  });
}

/** Fields of buildLayerOwnershipRecord. */
export interface BuildLayerOwnershipRecordOptions {
  readonly layerName: string;
  readonly ownerSubject: string;
  readonly ownedSince: string;
}

/** Stamps and validates one layer-ownership record (loud on malformed fields). */
export function buildLayerOwnershipRecord(options: BuildLayerOwnershipRecordOptions): LayerOwnershipRecord {
  return parseLayerOwnershipRecord({
    schema_version: LAYER_OWNERSHIP_SCHEMA_VERSION,
    layer_name: options.layerName,
    owner_subject: options.ownerSubject,
    owned_since: options.ownedSince,
  });
}

/** Serializes a user record to its wire JSON shape. */
export function userRecordToJson(record: UserRecord): JsonValue {
  return {
    schema_version: record.schemaVersion,
    subject: record.subject,
    display_name: record.displayName,
    role: record.role,
    created_at: record.createdAt,
  };
}

/** Serializes a layer-ownership record to its wire JSON shape. */
export function layerOwnershipToJson(record: LayerOwnershipRecord): JsonValue {
  return {
    schema_version: record.schemaVersion,
    layer_name: record.layerName,
    owner_subject: record.ownerSubject,
    owned_since: record.ownedSince,
  };
}

/** The state-store key of one account's record. */
export function userStoreKey(subject: string): StoreKey {
  return storeKey(`${USERS_NAMESPACE}${NAMESPACE_SEPARATOR}${storeSlug(subject)}`);
}

/** The state-store key of one layer's ownership record. */
export function layerOwnershipStoreKey(layerName: string): StoreKey {
  return storeKey(`${LAYER_OWNERSHIP_NAMESPACE}${NAMESPACE_SEPARATOR}${storeSlug(layerName)}`);
}
