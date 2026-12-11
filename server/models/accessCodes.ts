import { InvalidAccessCodeRecordError, InvalidStoreKeyError } from "./errors.ts";
import type { JsonValue } from "./json.ts";
import { NAMESPACE_SEPARATOR, storeKey, storeNamespaceOf } from "./store.ts";
import type { StoreKey, StoreNamespace } from "./store.ts";

// The access-code record contract of the per-user scoping decision
// (issue 28, ADR-0105 draft): personal access codes are the one static
// credential, kept alongside the OIDC credentials by design. Only the
// SHA-256 hash of a code is ever stored - the hash IS the store
// identifier (lowercase hex fits the [a-z0-9-] identifier alphabet, no
// slug encoding is needed), so a code lookup is one keyed read and the
// clear code never persists. Wire field names are snake_case, an
// unknown schema_version is rejected loudly at read time
// (engineering-rules F5), and the validators follow the record
// contracts' reject pattern: a never-returning function only narrows
// control flow when it is a module-level declaration called directly.

/** The schema version this contract writes; unknown versions are rejected on read. */
export const ACCESS_CODE_SCHEMA_VERSION = 1;

/** The state-store namespace holding one record per issued code, keyed by the code's SHA-256 hash. */
export const ACCESS_CODES_NAMESPACE: StoreNamespace = storeNamespaceOf("access-codes");

// The exact shape hashAccessCode emits: 64 lowercase hex digits. Any
// other value can never be a lookup key, so accessCodeStoreKey rejects
// it with the typed store-key error instead of writing a dead record.
const ACCESS_CODE_HASH_PATTERN = /^[0-9a-f]{64}$/;

/**
 * The state-store key of one access code, throwing
 * InvalidStoreKeyError on anything but a 64-digit lowercase hex hash.
 */
export function accessCodeStoreKey(accessCodeHash: string): StoreKey {
  if (!ACCESS_CODE_HASH_PATTERN.test(accessCodeHash)) {
    throw new InvalidStoreKeyError({ key: `${ACCESS_CODES_NAMESPACE}${NAMESPACE_SEPARATOR}${accessCodeHash}` });
  }
  // Justification: the pattern above guarantees the identifier half is
  // store-alphabet clean, so the brand is sound.
  return storeKey(`${ACCESS_CODES_NAMESPACE}${NAMESPACE_SEPARATOR}${accessCodeHash}`);
}

/**
 * The synthetic subject of an account created through the consent
 * route: derived from the code's hash, so it is unique per code and
 * [a-z0-9-] clean for the users/ key. It binds to no OIDC subject
 * until the account-linking UX of issue 31 says otherwise.
 */
export function codeAccountSubject(accessCodeHash: string): string {
  return `code-${accessCodeHash}`;
}

/** The stored access-code record: which subject one issued code resolves to. */
export interface AccessCodeRecord {
  readonly schemaVersion: typeof ACCESS_CODE_SCHEMA_VERSION;
  readonly subject: string;
  readonly issuedAt: string;
}

// The ISO 8601 shape Date.toISOString emits, restated here so the
// typed error belongs to this contract, not to another one's.
const ISO_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** Fields of the reject funnel and of one object-field read. */
interface RejectOptions {
  readonly payload: unknown;
  readonly violation: string;
}

interface ReadFieldOptions {
  readonly record: Record<string, unknown>;
  readonly field: string;
}

function readField(options: ReadFieldOptions): unknown {
  return options.record[options.field];
}

/** Throws the typed access-code-contract error; every validator funnels through here. */
function rejectAccessCode(options: RejectOptions): never {
  throw new InvalidAccessCodeRecordError({ payload: options.payload, violation: options.violation });
}

/**
 * Validates a stored JSON value into an AccessCodeRecord, throwing
 * InvalidAccessCodeRecordError on an unknown schema_version or any
 * violated field rule.
 */
export function parseAccessCodeRecord(value: JsonValue): AccessCodeRecord {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    rejectAccessCode({ payload: value, violation: "record must be a JSON object" });
  }
  // Justification: typeof and the null/array checks narrow to a record.
  const record = value as Record<string, unknown>;
  const schemaVersion = readField({ record, field: "schema_version" });
  if (schemaVersion !== ACCESS_CODE_SCHEMA_VERSION) {
    rejectAccessCode({ payload: value, violation: `unsupported schema_version: ${JSON.stringify(schemaVersion)}` });
  }
  const subject = readField({ record, field: "subject" });
  if (typeof subject !== "string" || subject.trim() === "") {
    rejectAccessCode({ payload: value, violation: "subject must be a non-empty string" });
  }
  const issuedAt = readField({ record, field: "issued_at" });
  if (
    typeof issuedAt !== "string" ||
    !ISO_TIMESTAMP_PATTERN.test(issuedAt) ||
    Number.isNaN(Date.parse(issuedAt))
  ) {
    rejectAccessCode({ payload: value, violation: "issued_at must be an ISO 8601 UTC timestamp" });
  }
  return {
    schemaVersion: ACCESS_CODE_SCHEMA_VERSION,
    subject,
    issuedAt,
  };
}

/** Fields of buildAccessCodeRecord. */
export interface BuildAccessCodeRecordOptions {
  readonly subject: string;
  readonly issuedAt: string;
}

/**
 * Stamps and validates one access-code record. Validation goes through
 * parseAccessCodeRecord, so a malformed field is rejected at build
 * time, never written to the store.
 */
export function buildAccessCodeRecord(options: BuildAccessCodeRecordOptions): AccessCodeRecord {
  return parseAccessCodeRecord({
    schema_version: ACCESS_CODE_SCHEMA_VERSION,
    subject: options.subject,
    issued_at: options.issuedAt,
  });
}

/** Serializes an access-code record to its wire JSON shape. */
export function accessCodeRecordToJson(record: AccessCodeRecord): JsonValue {
  return {
    schema_version: record.schemaVersion,
    subject: record.subject,
    issued_at: record.issuedAt,
  };
}
