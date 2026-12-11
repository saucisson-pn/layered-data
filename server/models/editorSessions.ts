import { isUserFormalismName, userFormalismName } from "../../src/domain/formalismNames.ts";
import type { FormalismName } from "../../src/domain/formalismNames.ts";
import { isLayerName } from "./layers.ts";
import { InvalidEditorSessionRecordError } from "./errors.ts";
import type { JsonValue } from "./json.ts";
import { NAMESPACE_SEPARATOR, storeKey, storeNamespaceOf } from "./store.ts";
import type { StoreKey, StoreNamespace } from "./store.ts";
import { storeSlug, subjectNamespace } from "./users.ts";

// The editor-session record contract (issues 29 and 30): the living
// additions of one account's editor session as a versioned record
// of the one StateStore (original ADR-0110, rebuilt per-user:
// accounts exist since issue 27, so the session is keyed by the
// authenticated subject instead of shared by the whole workshop). An
// addition is one drafted formalism's complete source block, named
// by its full @owner/name (ADR-0106: a draft is born namespaced, so
// publication never renames it); the version carries the
// optimistic-locking base of the gesture protocol. Wire field names
// are snake_case (engineering-rules N8.4); an unknown schema_version
// is rejected loudly on read (engineering-rules F5), never coerced.

/** The schema version this contract writes; earlier known versions are read, unknown ones rejected. */
export const EDITOR_SESSION_SCHEMA_VERSION = 2;

/** The schema versions this contract reads; version 1 is the pre-namespace shape (bare addition names). */
const READABLE_SCHEMA_VERSIONS: readonly number[] = [1, 2];

/** The state-store namespace holding one record per account's session, keyed by subject slug. */
export const EDITOR_SESSIONS_NAMESPACE: StoreNamespace = storeNamespaceOf("editor-sessions");

/** One drafted layer of the session: its claimed name and its complete source block. */
export interface EditorSessionAddition {
  readonly name: FormalismName;
  readonly source: string;
}

/** The stored editor-session record: one account's living additions under one version. */
export interface EditorSessionRecord {
  readonly schemaVersion: typeof EDITOR_SESSION_SCHEMA_VERSION;
  readonly subject: string;
  readonly version: number;
  readonly additions: readonly EditorSessionAddition[];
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

/** Throws the typed editor-session-contract error; every validator funnels through here. */
function rejectEditorSession(options: RejectOptions): never {
  throw new InvalidEditorSessionRecordError({ payload: options.payload, violation: options.violation });
}

/** Fields of one object-field read on an untrusted payload. */
interface ReadFieldOptions {
  readonly record: Record<string, unknown>;
  readonly field: string;
}

function readField(options: ReadFieldOptions): unknown {
  return options.record[options.field];
}

/** Upgrades one version 1 addition (a bare layer name) to a namespaced formalism name under the session owner's namespace. */
function upgradeAdditionV1(name: string, subject: string): EditorSessionAddition["name"] {
  // Justification: the v1 name passed isLayerName, so it is one grammar-writable segment.
  return userFormalismName({ owner: subjectNamespace(subject), layer: name });
}

/**
 * Validates a stored JSON value into an EditorSessionRecord, throwing
 * InvalidEditorSessionRecordError on an unknown schema_version, a
 * non-integer version or any violated field rule. A version 1 record
 * (the pre-namespace shape of issue 29) is upgraded to the current
 * contract: its bare addition names are namespaced under the owner.
 */
export function parseEditorSessionRecord(value: JsonValue): EditorSessionRecord {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    rejectEditorSession({ payload: value, violation: "record must be a JSON object" });
  }
  // Justification: typeof and the null/array checks narrow to a record.
  const record = value as Record<string, unknown>;
  const schemaVersion = readField({ record, field: "schema_version" });
  if (typeof schemaVersion !== "number" || !READABLE_SCHEMA_VERSIONS.includes(schemaVersion)) {
    rejectEditorSession({ payload: value, violation: `unsupported schema_version: ${JSON.stringify(schemaVersion)}` });
  }
  const subject = readField({ record, field: "subject" });
  if (typeof subject !== "string" || subject.trim() === "") {
    rejectEditorSession({ payload: value, violation: "subject must be a non-empty string" });
  }
  const version = readField({ record, field: "version" });
  if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 0) {
    rejectEditorSession({ payload: value, violation: "version must be a non-negative integer" });
  }
  const rawAdditions = readField({ record, field: "additions" });
  if (!Array.isArray(rawAdditions)) {
    rejectEditorSession({ payload: value, violation: "additions must be an array" });
  }
  const additions: EditorSessionAddition[] = [];
  for (const rawAddition of rawAdditions) {
    if (typeof rawAddition !== "object" || rawAddition === null || Array.isArray(rawAddition)) {
      rejectEditorSession({ payload: rawAddition, violation: "each addition must be a JSON object" });
    }
    // Justification: the typeof/null/array checks above narrow to a record.
    const addition = rawAddition as Record<string, unknown>;
    const name = readField({ record: addition, field: "name" });
    // Version 1 additions (the pre-namespace shape of issue 29) carried bare layer names; version 2 requires the full @owner/name.
    if (typeof name !== "string" || (schemaVersion === 1 ? !isLayerName(name) : !isUserFormalismName(name))) {
      rejectEditorSession({
        payload: rawAddition,
        violation: schemaVersion === 1 ? "each addition name must be a layer name the grammar can write" : "each addition name must be a user formalism name (@owner/name) the grammar can write",
      });
    }
    // Justification: the version-2 guard above rejected any name failing isUserFormalismName, so the cast restates the narrowed brand.
    const upgradedName: FormalismName = schemaVersion === 1 ? upgradeAdditionV1(name, subject) : (name as FormalismName);
    const source = readField({ record: addition, field: "source" });
    if (typeof source !== "string" || source.trim() === "") {
      rejectEditorSession({ payload: rawAddition, violation: "each addition source must be a non-empty string" });
    }
    additions.push({ name: upgradedName, source });
  }
  const updatedAt = readField({ record, field: "updated_at" });
  if (
    typeof updatedAt !== "string" ||
    !ISO_TIMESTAMP_PATTERN.test(updatedAt) ||
    Number.isNaN(Date.parse(updatedAt))
  ) {
    rejectEditorSession({ payload: value, violation: "updated_at must be an ISO 8601 UTC timestamp" });
  }
  return {
    schemaVersion: EDITOR_SESSION_SCHEMA_VERSION,
    subject,
    version,
    additions,
    updatedAt,
  };
}

/** Fields of buildEditorSessionRecord. */
export interface BuildEditorSessionRecordOptions {
  readonly subject: string;
  readonly version: number;
  readonly additions: readonly EditorSessionAddition[];
  readonly updatedAt: string;
}

/**
 * Stamps and validates one editor-session record. Validation goes
 * through parseEditorSessionRecord, so a malformed field is rejected
 * at build time, never written to the store.
 */
export function buildEditorSessionRecord(options: BuildEditorSessionRecordOptions): EditorSessionRecord {
  return parseEditorSessionRecord({
    schema_version: EDITOR_SESSION_SCHEMA_VERSION,
    subject: options.subject,
    version: options.version,
    additions: options.additions.map((addition) => ({ name: addition.name, source: addition.source })),
    updated_at: options.updatedAt,
  });
}

/** Serializes an editor-session record to its wire JSON shape. */
export function editorSessionToJson(record: EditorSessionRecord): JsonValue {
  return {
    schema_version: record.schemaVersion,
    subject: record.subject,
    version: record.version,
    additions: record.additions.map((addition) => ({ name: addition.name, source: addition.source })),
    updated_at: record.updatedAt,
  };
}

/** The state-store key of one account's session record. */
export function editorSessionStoreKey(subject: string): StoreKey {
  return storeKey(`${EDITOR_SESSIONS_NAMESPACE}${NAMESPACE_SEPARATOR}${storeSlug(subject)}`);
}
