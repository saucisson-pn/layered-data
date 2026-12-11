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
// The validators follow the verdict contract's reject pattern: a
// never-returning function only narrows control flow when it is a
// module-level declaration called directly - never through a parameter.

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

/**
 * The owner segment of a formalism name (rebuild item 30, ADR-0106):
 * the account's store slug made writable by the .ld grammar. The slug
 * alphabet is [a-z0-9-], which the grammar writes in an identifier
 * body; a slug that opens with "-" cannot start an identifier, so the
 * leading dash becomes "_" - an underscore the slug alphabet never
 * emits, so the mapping stays injective. Every formalism this account
 * owns is named `@<subjectNamespace(subject)>/<name>`.
 */
export function subjectNamespace(subject: string): string {
  const slug = storeSlug(subject);
  return slug.startsWith("-") ? `_${slug.slice(1)}` : slug;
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

/**
 * Validates a stored JSON value into a UserRecord, throwing
 * InvalidUserRecordError on an unknown schema_version (loud, per
 * engineering-rules F5) or any violated field rule.
 */
export function parseUserRecord(value: JsonValue): UserRecord {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    rejectUser({ payload: value, violation: "record must be a JSON object" });
  }
  // Justification: typeof and the null/array checks narrow to a record.
  const record = value as Record<string, unknown>;
  const schemaVersion = readField({ record, field: "schema_version" });
  if (schemaVersion !== USER_SCHEMA_VERSION) {
    rejectUser({ payload: value, violation: `unsupported schema_version: ${JSON.stringify(schemaVersion)}` });
  }
  const role = readField({ record, field: "role" });
  if (role !== "user" && role !== "admin") {
    rejectUser({ payload: value, violation: "role must be user or admin" });
  }
  const subject = readField({ record, field: "subject" });
  if (typeof subject !== "string" || subject.trim() === "") {
    rejectUser({ payload: value, violation: "subject must be a non-empty string" });
  }
  const displayName = readField({ record, field: "display_name" });
  if (typeof displayName !== "string" || displayName.trim() === "") {
    rejectUser({ payload: value, violation: "display_name must be a non-empty string" });
  }
  const createdAt = readField({ record, field: "created_at" });
  if (
    typeof createdAt !== "string" ||
    !ISO_TIMESTAMP_PATTERN.test(createdAt) ||
    Number.isNaN(Date.parse(createdAt))
  ) {
    rejectUser({ payload: value, violation: "created_at must be an ISO 8601 UTC timestamp" });
  }
  return {
    schemaVersion: USER_SCHEMA_VERSION,
    subject,
    displayName,
    role,
    createdAt,
  };
}

/**
 * Validates a stored JSON value into a LayerOwnershipRecord, throwing
 * InvalidLayerOwnershipError on an unknown schema_version or any
 * violated field rule. The layer-name grammar itself is judged at the
 * door in issue 29; the record contract requires a non-empty name.
 */
export function parseLayerOwnershipRecord(value: JsonValue): LayerOwnershipRecord {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    rejectOwnership({ payload: value, violation: "record must be a JSON object" });
  }
  // Justification: typeof and the null/array checks narrow to a record.
  const record = value as Record<string, unknown>;
  const schemaVersion = readField({ record, field: "schema_version" });
  if (schemaVersion !== LAYER_OWNERSHIP_SCHEMA_VERSION) {
    rejectOwnership({ payload: value, violation: `unsupported schema_version: ${JSON.stringify(schemaVersion)}` });
  }
  const layerName = readField({ record, field: "layer_name" });
  if (typeof layerName !== "string" || layerName.trim() === "") {
    rejectOwnership({ payload: value, violation: "layer_name must be a non-empty string" });
  }
  const ownerSubject = readField({ record, field: "owner_subject" });
  if (typeof ownerSubject !== "string" || ownerSubject.trim() === "") {
    rejectOwnership({ payload: value, violation: "owner_subject must be a non-empty string" });
  }
  const ownedSince = readField({ record, field: "owned_since" });
  if (
    typeof ownedSince !== "string" ||
    !ISO_TIMESTAMP_PATTERN.test(ownedSince) ||
    Number.isNaN(Date.parse(ownedSince))
  ) {
    rejectOwnership({ payload: value, violation: "owned_since must be an ISO 8601 UTC timestamp" });
  }
  return {
    schemaVersion: LAYER_OWNERSHIP_SCHEMA_VERSION,
    layerName,
    ownerSubject,
    ownedSince,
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
