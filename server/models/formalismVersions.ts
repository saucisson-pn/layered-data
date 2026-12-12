import { isBareFormalismName, isUserFormalismName } from "../../src/domain/formalismNames.ts";
import type { FormalismName } from "../../src/domain/formalismNames.ts";
import type { LayerName } from "../../src/domain/identifiers.ts";
import type { VersionLevel } from "../../src/domain/versionClassifier.ts";
import { InvalidFormalismVersionRecordError } from "./errors.ts";
import type { JsonValue } from "./json.ts";
import { storeKey, storeNamespaceOf } from "./store.ts";
import type { StoreKey, StoreNamespace } from "./store.ts";
import { storeSlug } from "./users.ts";

// The formalism-version record contract (issue 32, ADR-0108 draft): one
// frozen version of one formalism as a versioned record of the one
// StateStore, the same audit rule as every server-side state (issue
// 06; original issue #148's formalism_versions table). Versions are
// assigned by the workshop, never chosen by the author (ADR-0108
// draft, original ADR-0116 rule 1): the classifier of issue 33
// inspects the diff against the previous frozen version and picks the
// level, the freeze of issue 36 stamps the record. A version record
// is born frozen - a draft has no version record at all, which is why
// drafts never resolve (ADR-0108 draft rule 2): the bare name
// resolves to the latest frozen version of the latest major, and a
// formalism that was never frozen answers nothing. Each frozen
// version carries the fingerprint of its certified dump (rule 4:
// drift policing at assembly, issue 34) and the full source snapshot
// of the frozen layer (the freeze of issue 36 owns the write; this
// contract owns the shape). Wire field names are snake_case
// (engineering-rules N8.4); an unknown schema_version is rejected
// loudly on read (engineering-rules F5), never coerced. There is no
// earlier version to read: this contract is born at version 1 and
// every earlier shape is unknown by construction. The kernel is a
// set of built-in frozen formalisms (issue 37, original #158): a
// version record's name is a user formalism's @owner/name or a
// built-in's bare name, one concept for the trunk and the user
// layers - a value-space extension inside schema_version 1 (the
// contract is unreleased, no earlier shape exists to migrate), the
// same judgement as the frozen status of issue 36.

/** The schema version this contract writes; it is also the only version it reads. */
export const FORMALISM_VERSION_SCHEMA_VERSION = 1;

/** The schema versions this contract reads: version 1 alone, there is no earlier shape. */
const READABLE_SCHEMA_VERSIONS: readonly number[] = [1];

/** The status a formalism-version record carries: frozen is the only status a version can have. */
export type FormalismVersionStatus = "frozen";

/** A validated semantic version string, three dot-separated numeric parts ("1.2.3"). */
export type SemVerString = string & { readonly __brand: "SemVerString" };

/** The parsed semantic version: three non-negative integers. */
export interface SemVer {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
}

// The semver shape the freeze stamps: three numeric groups, the
// original's pattern kept verbatim (the behavioral reference, issue
// #148) - no build metadata, no prerelease, the workshop's versions
// are plain triples.
const SEMVER_PATTERN = /^(\d+)\.(\d+)\.(\d+)$/;

/** Fields of one object-field read on an untrusted payload. */
interface ReadFieldOptions {
  readonly record: Record<string, unknown>;
  readonly field: string;
}

function readField(options: ReadFieldOptions): unknown {
  return options.record[options.field];
}

/** Fields of the reject funnel (one typed contract error). */
interface RejectOptions {
  readonly payload: unknown;
  readonly violation: string;
}

/** Throws the typed formalism-version-contract error; every validator funnels through here. */
function rejectFormalismVersion(options: RejectOptions): never {
  throw new InvalidFormalismVersionRecordError({ payload: options.payload, violation: options.violation });
}

/** Fields of parseSemVerString. */
export interface ParseSemVerOptions {
  /** The raw value to validate and parse. */
  readonly semver: unknown;
}

/** The outcome of a semver read: the parsed triple, or the violation that refused it. */
export type SemVerParseOutcome = { readonly parsed: SemVer; readonly violation: null } | { readonly parsed: null; readonly violation: string };

/**
 * Validates and parses one semantic version string (three
 * dot-separated numeric parts, the original issue #148 pattern kept
 * verbatim). Returns the triple or the violation; the caller decides
 * whether the violation is a typed contract error or something else.
 */
export function parseSemVerString(options: ParseSemVerOptions): SemVerParseOutcome {
  const { semver } = options;
  if (typeof semver !== "string") {
    return { parsed: null, violation: "semver must be a string" };
  }
  const match = SEMVER_PATTERN.exec(semver);
  if (match === null) {
    return { parsed: null, violation: "semver must be three dot-separated numeric parts" };
  }
  return {
    parsed: {
      major: Number(match[1]),
      minor: Number(match[2]),
      patch: Number(match[3]),
    },
    violation: null,
  };
}

/** Fields of compareSemVer. */
export interface CompareSemVerOptions {
  readonly first: SemVer;
  readonly second: SemVer;
}

/**
 * Compares two semantic versions: major, then minor, then patch.
 * Negative when the first is older, positive when newer, zero on a tie.
 */
export function compareSemVer(options: CompareSemVerOptions): number {
  const { first, second } = options;
  if (first.major !== second.major) return first.major - second.major;
  if (first.minor !== second.minor) return first.minor - second.minor;
  return first.patch - second.patch;
}

/** Fields of nextSemVer. */
export interface NextSemVerOptions {
  /** The previous frozen version's semver, null when this is the formalism's first freeze. */
  readonly previous: SemVerString | null;
  /** The level the workshop's classifier assigned (issue 33); never chosen by the author. */
  readonly level: VersionLevel;
}

/**
 * The next semver after a freeze (ADR-0108 draft rule 1): 1.0.0 for
 * the first publication of a formalism - the draft replaces semver's
 * 0.x.y zone, a version 0 is never stamped - otherwise the assigned
 * level's component is incremented and the deeper components reset.
 */
export function nextSemVer(options: NextSemVerOptions): SemVerString {
  const { previous, level } = options;
  if (previous === null) {
    // Justification: the constant is the canonical first triple; formatting it keeps one definition of the shape.
    return formatSemVer({ semver: { major: 1, minor: 0, patch: 0 } });
  }
  const outcome = parseSemVerString({ semver: previous });
  if (outcome.parsed === null) {
    throw new InvalidFormalismVersionRecordError({ payload: previous, violation: outcome.violation });
  }
  const semver = outcome.parsed;
  if (level === "MAJOR") return formatSemVer({ semver: { major: semver.major + 1, minor: 0, patch: 0 } });
  if (level === "MINOR") return formatSemVer({ semver: { major: semver.major, minor: semver.minor + 1, patch: 0 } });
  return formatSemVer({ semver: { major: semver.major, minor: semver.minor, patch: semver.patch + 1 } });
}

/** Fields of formatSemVer. */
export interface FormatSemVerOptions {
  readonly semver: SemVer;
}

/** Formats one parsed triple back to its string shape; the parts are validated by the parser, never here. */
function formatSemVer(options: FormatSemVerOptions): SemVerString {
  const { semver } = options;
  // Justification: the components come from the pattern above (or an increment of one), so the brand is sound.
  return `${semver.major}.${semver.minor}.${semver.patch}` as SemVerString;
}

/** Fields of asSemVerString. */
export interface AsSemVerStringOptions {
  readonly value: string;
}

/**
 * Validates one raw string and brands it as a SemVerString, throwing
 * InvalidFormalismVersionRecordError on a malformed shape; the freeze
 * and the classifier call this at their boundaries, never a bare cast.
 */
export function asSemVerString(options: AsSemVerStringOptions): SemVerString {
  const outcome = parseSemVerString({ semver: options.value });
  if (outcome.parsed === null) {
    throw new InvalidFormalismVersionRecordError({ payload: options.value, violation: outcome.violation });
  }
  return options.value as SemVerString;
}

/** The state-store namespace holding one record per frozen version, keyed by name-and-semver slug. */
export const FORMALISM_VERSIONS_NAMESPACE: StoreNamespace = storeNamespaceOf("layer-versions");

/** The stored formalism-version record: one frozen version's source snapshot, fingerprint and freeze instant. */
/** A version record's name: the user formalism's @owner/name, or the built-in's bare name (issue 37). */
export type VersionedFormalismName = FormalismName | LayerName;

export interface FormalismVersionRecord {
  readonly schemaVersion: typeof FORMALISM_VERSION_SCHEMA_VERSION;
  readonly name: VersionedFormalismName;
  readonly semver: SemVerString;
  readonly status: FormalismVersionStatus;
  readonly source: string;
  readonly frozenAt: string;
  readonly dumpFingerprint: string | null;
}

// The ISO 8601 shape Date.toISOString emits, the same pattern the
// shared-layer contract validates; restated here so the typed error
// belongs to this contract, not to the shared layers'.
const ISO_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/**
 * Validates a stored JSON value into a FormalismVersionRecord,
 * throwing InvalidFormalismVersionRecordError on an unknown
 * schema_version or any violated field rule.
 */
export function parseFormalismVersionRecord(value: JsonValue): FormalismVersionRecord {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    rejectFormalismVersion({ payload: value, violation: "record must be a JSON object" });
  }
  // Justification: typeof and the null/array checks narrow to a record.
  const record = value as Record<string, unknown>;
  const schemaVersion = readField({ record, field: "schema_version" });
  if (typeof schemaVersion !== "number" || !READABLE_SCHEMA_VERSIONS.includes(schemaVersion)) {
    rejectFormalismVersion({ payload: value, violation: `unsupported schema_version: ${JSON.stringify(schemaVersion)}` });
  }
  const name = readField({ record, field: "name" });
  if (typeof name !== "string" || (!isUserFormalismName(name) && !isBareFormalismName(name))) {
    rejectFormalismVersion({ payload: value, violation: "name must be a formalism name the grammar can write (@owner/name, or a built-in's bare name)" });
  }
  const semverField = readField({ record, field: "semver" });
  const semverOutcome = parseSemVerString({ semver: semverField });
  if (semverOutcome.parsed === null) {
    rejectFormalismVersion({ payload: value, violation: `semver is invalid: ${semverOutcome.violation}` });
  }
  const statusField = readField({ record, field: "status" });
  if (statusField !== "frozen") {
    rejectFormalismVersion({ payload: value, violation: `unsupported status: ${JSON.stringify(statusField)}` });
  }
  const source = readField({ record, field: "source" });
  if (typeof source !== "string" || source.trim() === "") {
    rejectFormalismVersion({ payload: value, violation: "source must be a non-empty string" });
  }
  const frozenAt = readField({ record, field: "frozen_at" });
  if (
    typeof frozenAt !== "string" ||
    !ISO_TIMESTAMP_PATTERN.test(frozenAt) ||
    Number.isNaN(Date.parse(frozenAt))
  ) {
    rejectFormalismVersion({ payload: value, violation: "frozen_at must be an ISO 8601 UTC timestamp" });
  }
  const dumpFingerprint = readField({ record, field: "dump_fingerprint" });
  if (dumpFingerprint !== null && typeof dumpFingerprint !== "string") {
    rejectFormalismVersion({ payload: value, violation: "dump_fingerprint must be a string or null" });
  }
  return {
    schemaVersion: FORMALISM_VERSION_SCHEMA_VERSION,
    // Justification: the guard above rejected any name failing both name rules, so the cast restates the narrowed brand.
    name: name as VersionedFormalismName,
    // Justification: the semver guard above rejected any string the pattern refuses, so the cast restates the narrowed brand.
    semver: semverField as SemVerString,
    status: "frozen",
    source,
    frozenAt,
    dumpFingerprint,
  };
}

/** Fields of buildFormalismVersionRecord. */
export interface BuildFormalismVersionRecordOptions {
  readonly name: VersionedFormalismName;
  readonly semver: SemVerString;
  readonly source: string;
  readonly frozenAt: string;
  /** The fingerprint of the certified dump (ADR-0108 draft rule 4); null until the assembly measures it (issue 34). */
  readonly dumpFingerprint: string | null;
}

/**
 * Stamps and validates one formalism-version record, always frozen -
 * the freeze of issue 36 is the only writer. Validation goes through
 * parseFormalismVersionRecord, so a malformed field is rejected at
 * build time, never written to the store.
 */
export function buildFormalismVersionRecord(options: BuildFormalismVersionRecordOptions): FormalismVersionRecord {
  return parseFormalismVersionRecord({
    schema_version: FORMALISM_VERSION_SCHEMA_VERSION,
    name: options.name,
    semver: options.semver,
    status: "frozen",
    source: options.source,
    frozen_at: options.frozenAt,
    dump_fingerprint: options.dumpFingerprint,
  });
}

/** Serializes a formalism-version record to its wire JSON shape. */
export function formalismVersionToJson(record: FormalismVersionRecord): JsonValue {
  return {
    schema_version: record.schemaVersion,
    name: record.name,
    semver: record.semver,
    status: record.status,
    source: record.source,
    frozen_at: record.frozenAt,
    dump_fingerprint: record.dumpFingerprint,
  };
}

/** Fields of formalismVersionStoreKey. */
export interface FormalismVersionStoreKeyOptions {
  readonly name: VersionedFormalismName;
  readonly semver: SemVerString;
}

/** The state-store key of one frozen version: the formalism's name and semver in one injective slug. */
export function formalismVersionStoreKey(options: FormalismVersionStoreKeyOptions): StoreKey {
  return storeKey(`${FORMALISM_VERSIONS_NAMESPACE}/${storeSlug(`${options.name}@${options.semver}`)}`);
}
