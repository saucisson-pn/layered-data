import { InvalidModelEditorSessionRecordError } from "./errors.ts";
import type { JsonValue } from "./json.ts";
import { storeKey, storeNamespaceOf } from "./store.ts";
import type { StoreKey, StoreNamespace } from "./store.ts";
import { storeSlug, subjectNamespace } from "./users.ts";
import { userFormalismName, isBareFormalismName, isUserFormalismName, splitUserFormalismName } from "../../src/domain/formalismNames.ts";
import type { FormalismName } from "../../src/domain/formalismNames.ts";

// The model-editor-session record contract (issue 41, original
// #198, #218 to #221; original ADR-0110's resumable session, rebuilt
// per-user): ONE canvas per account, stored server-side through the
// one StateStore and resumable - the model being drawn, its formalism
// and display, the placed elements with their positions, the arcs
// with their inflection points (original #220), all under one
// optimistic version (the same protocol as the gesture session of
// issues 29-30: a save carrying a stale base answers 409 with the
// current record, never a silent overwrite). The elements carry the
// type the palette declared (a glyph of the formalism's display,
// original #218) and their canvas position; the arcs reference their
// two ends by element id and carry ordered waypoints. Wire field
// names are snake_case (engineering-rules N8.4); an unknown
// schema_version is rejected loudly on read (engineering-rules F5),
// never coerced.

/** The schema version this contract writes; it is also the only version it reads. */
export const MODEL_EDITOR_SESSION_SCHEMA_VERSION = 1;

/** The schema versions this contract reads: version 1 alone, there is no earlier shape. */
const READABLE_SCHEMA_VERSIONS: readonly number[] = [1];

/** The state-store namespace holding one record per account, keyed by subject slug. */
export const MODEL_EDITOR_SESSIONS_NAMESPACE: StoreNamespace = storeNamespaceOf("model-editor-sessions");

/** A validated canvas element identifier: a non-empty string, branded at the parse boundary. */
export type ModelElementId = string & { readonly __modelElementId: "ModelElementId" };

/** A validated canvas arc identifier: a non-empty string, branded at the parse boundary. */
export type ModelArcId = string & { readonly __modelArcId: "ModelArcId" };

/** One placed element of the canvas: the palette type it instantiates and its position. */
export interface ModelElement {
  readonly id: ModelElementId;
  /** The formalism member type this element instantiates (the palette's own vocabulary). */
  readonly type: string;
  readonly x: number;
  readonly y: number;
}

/** One inflection point of an arc (original #220's waypoints). */
export interface ModelWaypoint {
  readonly x: number;
  readonly y: number;
}

/** One arc of the canvas: its type, its two element ends and its ordered inflection points. */
export interface ModelArc {
  readonly id: ModelArcId;
  readonly type: string;
  readonly source: ModelElementId;
  readonly target: ModelElementId;
  readonly waypoints: readonly ModelWaypoint[];
}

/** The model being drawn: its claimed name, its formalism and its display. */
export interface ModelTarget {
  readonly name: FormalismName;
  readonly formalism: string;
  readonly display: string;
}

/** The stored model-editor-session record: one account's resumable canvas under one version. */
export interface ModelEditorSessionRecord {
  readonly schemaVersion: typeof MODEL_EDITOR_SESSION_SCHEMA_VERSION;
  readonly subject: string;
  readonly version: number;
  readonly model: ModelTarget;
  readonly elements: readonly ModelElement[];
  readonly arcs: readonly ModelArc[];
  readonly updatedAt: string;
}

// The ISO 8601 shape Date.toISOString emits, the same pattern the
// editor-session contract validates; restated here so the typed
// error belongs to this contract.
const ISO_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** Fields of the reject funnel (one typed contract error). */
interface RejectOptions {
  readonly payload: unknown;
  readonly violation: string;
}

/** Throws the typed model-editor-session contract error; every validator funnels through here. */
function rejectModelEditorSession(options: RejectOptions): never {
  throw new InvalidModelEditorSessionRecordError({ payload: options.payload, violation: options.violation });
}

/** Fields of one object-field read on an untrusted payload. */
interface ReadFieldOptions {
  readonly record: Record<string, unknown>;
  readonly field: string;
}

function readField(options: ReadFieldOptions): unknown {
  return options.record[options.field];
}

/** Fields of asRecord: one untrusted JSON value narrowed to a record. */
interface AsRecordOptions {
  readonly value: unknown;
  readonly payload: unknown;
  readonly what: string;
}

/** Narrows an untrusted JSON value to a record, rejecting non-objects loudly. */
function asRecord(options: AsRecordOptions): Record<string, unknown> {
  if (typeof options.value !== "object" || options.value === null || Array.isArray(options.value)) {
    rejectModelEditorSession({ payload: options.payload, violation: `${options.what} must be a JSON object` });
  }
  // Justification: typeof and the null/array checks narrow to a record.
  return options.value as Record<string, unknown>;
}

/** Fields of coordinateOf: one canvas coordinate read on an untrusted payload. */
interface CoordinateOptions {
  readonly value: unknown;
  readonly payload: unknown;
  readonly what: string;
}

/** Validates a canvas coordinate: a finite number, never an Infinity or a NaN. */
function coordinateOf(options: CoordinateOptions): number {
  if (typeof options.value !== "number" || !Number.isFinite(options.value)) {
    rejectModelEditorSession({ payload: options.payload, violation: `${options.what} must be a finite number` });
  }
  return options.value;
}

/** Brands a validated element id. */
function asModelElementId(value: string): ModelElementId {
  // Justification: the caller checked the id as a non-empty string.
  return value as ModelElementId;
}

/** Brands a validated arc id. */
function asModelArcId(value: string): ModelArcId {
  // Justification: the caller checked the id as a non-empty string.
  return value as ModelArcId;
}

/** Parses the schema_version field, rejecting any version this contract does not read. */
function parseSchemaVersion(options: { readonly record: Record<string, unknown>; readonly payload: unknown }): typeof MODEL_EDITOR_SESSION_SCHEMA_VERSION {
  const schemaVersion = readField({ record: options.record, field: "schema_version" });
  if (typeof schemaVersion !== "number" || !READABLE_SCHEMA_VERSIONS.includes(schemaVersion)) {
    rejectModelEditorSession({ payload: options.payload, violation: `unsupported schema_version: ${JSON.stringify(schemaVersion)}` });
  }
  // Justification: READABLE_SCHEMA_VERSIONS holds only the written version.
  return schemaVersion as typeof MODEL_EDITOR_SESSION_SCHEMA_VERSION;
}

/** Parses the subject field: a non-empty string. */
function parseSubject(options: { readonly record: Record<string, unknown>; readonly payload: unknown }): string {
  const subject = readField({ record: options.record, field: "subject" });
  if (typeof subject !== "string" || subject.trim() === "") {
    rejectModelEditorSession({ payload: options.payload, violation: "subject must be a non-empty string" });
  }
  return subject;
}

/** Parses the version field: a non-negative integer. */
function parseVersion(options: { readonly record: Record<string, unknown>; readonly payload: unknown }): number {
  const version = readField({ record: options.record, field: "version" });
  if (typeof version !== "number" || !Number.isInteger(version) || version < 0) {
    rejectModelEditorSession({ payload: options.payload, violation: "version must be a non-negative integer" });
  }
  return version;
}

/**
 * Parses the claimed model name into its namespaced form under the
 * session owner (ADR-0106): an already-namespaced name under the
 * owner's own namespace passes unchanged (the stored roundtrip must
 * be exact), a foreign namespace is refused loudly, a bare name is
 * namespaced, and any other shape is rejected as unwritable.
 */
function parseClaimedName(options: { readonly rawName: string; readonly subject: string; readonly payload: unknown }): FormalismName {
  if (isUserFormalismName(options.rawName)) {
    const segments = splitUserFormalismName(options.rawName);
    if (segments === null || segments.owner !== subjectNamespace(options.subject)) {
      rejectModelEditorSession({ payload: options.payload, violation: "model name must live under the session owner's namespace" });
    }
    return options.rawName;
  }
  if (isBareFormalismName(options.rawName)) {
    return userFormalismName({ owner: subjectNamespace(options.subject), layer: options.rawName });
  }
  return rejectModelEditorSession({ payload: options.payload, violation: "model name must be writable by the grammar" });
}

/** Parses the model field: its claimed name, its formalism and its display. */
function parseModelTarget(options: { readonly record: Record<string, unknown>; readonly subject: string; readonly payload: unknown }): ModelTarget {
  const model = asRecord({ value: readField({ record: options.record, field: "model" }), payload: options.payload, what: "model" });
  const modelName = readField({ record: model, field: "name" });
  const modelFormalism = readField({ record: model, field: "formalism" });
  const modelDisplay = readField({ record: model, field: "display" });
  if (typeof modelName !== "string" || typeof modelFormalism !== "string" || typeof modelDisplay !== "string" || modelFormalism === "" || modelDisplay === "") {
    rejectModelEditorSession({ payload: options.payload, violation: "model must carry a name, a formalism and a display" });
  }
  return {
    name: parseClaimedName({ rawName: modelName, subject: options.subject, payload: options.payload }),
    formalism: modelFormalism,
    display: modelDisplay,
  };
}

/** Parses one element of the elements array: a unique id, a type, finite coordinates. */
function parseElement(options: { readonly raw: unknown; readonly payload: unknown; readonly elementIds: Set<ModelElementId> }): ModelElement {
  const element = asRecord({ value: options.raw, payload: options.payload, what: "each element" });
  const id = readField({ record: element, field: "id" });
  const type = readField({ record: element, field: "type" });
  if (typeof id !== "string" || id === "" || typeof type !== "string" || type === "") {
    rejectModelEditorSession({ payload: options.payload, violation: "each element must carry a non-empty id and type" });
  }
  const elementId = asModelElementId(id);
  if (options.elementIds.has(elementId)) {
    rejectModelEditorSession({ payload: options.payload, violation: `duplicate element id: ${id}` });
  }
  options.elementIds.add(elementId);
  return {
    id: elementId,
    type,
    x: coordinateOf({ value: readField({ record: element, field: "x" }), payload: options.payload, what: "element x" }),
    y: coordinateOf({ value: readField({ record: element, field: "y" }), payload: options.payload, what: "element y" }),
  };
}

/** Parses the elements array of the record. */
function parseElements(options: { readonly record: Record<string, unknown>; readonly payload: unknown }): ModelElement[] {
  const elementsRaw = readField({ record: options.record, field: "elements" });
  if (!Array.isArray(elementsRaw)) {
    rejectModelEditorSession({ payload: options.payload, violation: "elements must be a JSON array" });
  }
  const elementIds = new Set<ModelElementId>();
  return elementsRaw.map((raw) => parseElement({ raw, payload: options.payload, elementIds }));
}

/** Parses one waypoint: finite coordinates. */
function parseWaypoint(options: { readonly raw: unknown; readonly payload: unknown }): ModelWaypoint {
  const waypoint = asRecord({ value: options.raw, payload: options.payload, what: "each waypoint" });
  return {
    x: coordinateOf({ value: readField({ record: waypoint, field: "x" }), payload: options.payload, what: "waypoint x" }),
    y: coordinateOf({ value: readField({ record: waypoint, field: "y" }), payload: options.payload, what: "waypoint y" }),
  };
}

/** Parses the waypoints array of one arc, in click order. */
function parseWaypoints(options: { readonly raw: unknown; readonly payload: unknown }): ModelWaypoint[] {
  if (!Array.isArray(options.raw)) {
    rejectModelEditorSession({ payload: options.payload, violation: "waypoints must be a JSON array" });
  }
  return options.raw.map((raw) => parseWaypoint({ raw, payload: options.payload }));
}

/** Parses one arc of the arcs array: a unique id, a type, two placed ends, ordered waypoints. */
function parseArc(options: {
  readonly raw: unknown;
  readonly payload: unknown;
  readonly arcIds: Set<ModelArcId>;
  readonly elementIds: Set<ModelElementId>;
}): ModelArc {
  const arc = asRecord({ value: options.raw, payload: options.payload, what: "each arc" });
  const id = readField({ record: arc, field: "id" });
  const type = readField({ record: arc, field: "type" });
  const source = readField({ record: arc, field: "source" });
  const target = readField({ record: arc, field: "target" });
  if (typeof id !== "string" || id === "" || typeof type !== "string" || type === "" || typeof source !== "string" || typeof target !== "string") {
    rejectModelEditorSession({ payload: options.payload, violation: "each arc must carry a non-empty id, type, source and target" });
  }
  const arcId = asModelArcId(id);
  if (options.arcIds.has(arcId)) {
    rejectModelEditorSession({ payload: options.payload, violation: `duplicate arc id: ${id}` });
  }
  options.arcIds.add(arcId);
  const sourceId = asModelElementId(source);
  const targetId = asModelElementId(target);
  if (!options.elementIds.has(sourceId) || !options.elementIds.has(targetId)) {
    rejectModelEditorSession({ payload: options.payload, violation: `arc ${id} references an unplaced element` });
  }
  return {
    id: arcId,
    type,
    source: sourceId,
    target: targetId,
    waypoints: parseWaypoints({ raw: readField({ record: arc, field: "waypoints" }), payload: options.payload }),
  };
}

/** Parses the arcs array of the record. */
function parseArcs(options: { readonly record: Record<string, unknown>; readonly payload: unknown; readonly elementIds: Set<ModelElementId> }): ModelArc[] {
  const arcsRaw = readField({ record: options.record, field: "arcs" });
  if (!Array.isArray(arcsRaw)) {
    rejectModelEditorSession({ payload: options.payload, violation: "arcs must be a JSON array" });
  }
  const arcIds = new Set<ModelArcId>();
  return arcsRaw.map((raw) => parseArc({ raw, payload: options.payload, arcIds, elementIds: options.elementIds }));
}

/** Parses the updated_at field: an ISO 8601 UTC timestamp. */
function parseUpdatedAt(options: { readonly record: Record<string, unknown>; readonly payload: unknown }): string {
  const updatedAt = readField({ record: options.record, field: "updated_at" });
  if (typeof updatedAt !== "string" || !ISO_TIMESTAMP_PATTERN.test(updatedAt) || Number.isNaN(Date.parse(updatedAt))) {
    rejectModelEditorSession({ payload: options.payload, violation: "updated_at must be an ISO 8601 UTC timestamp" });
  }
  return updatedAt;
}

/**
 * Validates a stored JSON value into a ModelEditorSessionRecord,
 * throwing InvalidModelEditorSessionRecordError on an unknown
 * schema_version or any violated field rule: unique element ids,
 * finite coordinates, arcs referencing existing elements, ordered
 * waypoints, a versioned whole.
 */
export function parseModelEditorSessionRecord(value: JsonValue): ModelEditorSessionRecord {
  const record = asRecord({ value, payload: value, what: "record" });
  const subject = parseSubject({ record, payload: value });
  const elements = parseElements({ record, payload: value });
  const elementIds = new Set<ModelElementId>(elements.map((element) => element.id));
  return {
    schemaVersion: parseSchemaVersion({ record, payload: value }),
    subject,
    version: parseVersion({ record, payload: value }),
    model: parseModelTarget({ record, subject, payload: value }),
    elements,
    arcs: parseArcs({ record, payload: value, elementIds }),
    updatedAt: parseUpdatedAt({ record, payload: value }),
  };
}

/**
 * Builds and validates one model-editor-session record: the claimed
 * model name is namespaced under the session owner (ADR-0106), the
 * elements' ids unique, the arcs' ends placed. Validation goes
 * through parseModelEditorSessionRecord, so a malformed field is
 * rejected at build time, never written to the store.
 */
export function buildModelEditorSessionRecord(options: {
  readonly subject: string;
  readonly version: number;
  readonly model: Readonly<{ name: string; formalism: string; display: string }>;
  readonly elements: readonly Readonly<{ id: string; type: string; x: number; y: number }>[];
  readonly arcs: readonly Readonly<{ id: string; type: string; source: string; target: string; waypoints: readonly ModelWaypoint[] }>[];
  readonly updatedAt: string;
}): ModelEditorSessionRecord {
  return parseModelEditorSessionRecord({
    schema_version: MODEL_EDITOR_SESSION_SCHEMA_VERSION,
    subject: options.subject,
    version: options.version,
    model: { name: options.model.name, formalism: options.model.formalism, display: options.model.display },
    elements: options.elements.map((element) => ({ id: element.id, type: element.type, x: element.x, y: element.y })),
    arcs: options.arcs.map((arc) => ({
      id: arc.id,
      type: arc.type,
      source: arc.source,
      target: arc.target,
      waypoints: arc.waypoints.map((waypoint) => ({ x: waypoint.x, y: waypoint.y })),
    })),
    updated_at: options.updatedAt,
  });
}

/** Serializes a model-editor-session record to its wire JSON shape. */
export function modelEditorSessionToJson(record: ModelEditorSessionRecord): JsonValue {
  return {
    schema_version: record.schemaVersion,
    subject: record.subject,
    version: record.version,
    model: { name: record.model.name, formalism: record.model.formalism, display: record.model.display },
    elements: record.elements.map((element) => ({ id: element.id, type: element.type, x: element.x, y: element.y })),
    arcs: record.arcs.map((arc) => ({
      id: arc.id,
      type: arc.type,
      source: arc.source,
      target: arc.target,
      waypoints: arc.waypoints.map((waypoint) => ({ x: waypoint.x, y: waypoint.y })),
    })),
    updated_at: record.updatedAt,
  };
}

/** Fields of modelEditorSessionStoreKey. */
export interface ModelEditorSessionStoreKeyOptions {
  readonly subject: string;
}

/** The state-store key of one account's session: the namespace and the subject slug. */
export function modelEditorSessionStoreKey(options: ModelEditorSessionStoreKeyOptions): StoreKey {
  return storeKey(`${MODEL_EDITOR_SESSIONS_NAMESPACE}/${storeSlug(options.subject)}`);
}
