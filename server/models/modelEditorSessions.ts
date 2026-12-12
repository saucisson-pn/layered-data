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

/** One placed element of the canvas: the palette type it instantiates and its position. */
export interface ModelElement {
  readonly id: string;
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
  readonly id: string;
  readonly type: string;
  readonly source: string;
  readonly target: string;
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

/** Validates a canvas coordinate: a finite number, never an Infinity or a NaN. */
function coordinateOf(value: unknown, payload: unknown, what: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    rejectModelEditorSession({ payload, violation: `${what} must be a finite number` });
  }
  return value;
}

/**
 * Validates a stored JSON value into a ModelEditorSessionRecord,
 * throwing InvalidModelEditorSessionRecordError on an unknown
 * schema_version or any violated field rule: unique element ids,
 * finite coordinates, arcs referencing existing elements, ordered
 * waypoints, a versioned whole.
 */
export function parseModelEditorSessionRecord(value: JsonValue): ModelEditorSessionRecord {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    rejectModelEditorSession({ payload: value, violation: "record must be a JSON object" });
  }
  // Justification: typeof and the null/array checks narrow to a record.
  const record = value as Record<string, unknown>;
  const schemaVersion = readField({ record, field: "schema_version" });
  if (typeof schemaVersion !== "number" || !READABLE_SCHEMA_VERSIONS.includes(schemaVersion)) {
    rejectModelEditorSession({ payload: value, violation: `unsupported schema_version: ${JSON.stringify(schemaVersion)}` });
  }
  const subject = readField({ record, field: "subject" });
  if (typeof subject !== "string" || subject.trim() === "") {
    rejectModelEditorSession({ payload: value, violation: "subject must be a non-empty string" });
  }
  const version = readField({ record, field: "version" });
  if (typeof version !== "number" || !Number.isInteger(version) || version < 0) {
    rejectModelEditorSession({ payload: value, violation: "version must be a non-negative integer" });
  }
  const modelRaw = readField({ record, field: "model" });
  if (typeof modelRaw !== "object" || modelRaw === null || Array.isArray(modelRaw)) {
    rejectModelEditorSession({ payload: value, violation: "model must be a JSON object" });
  }
  const model = modelRaw as Record<string, unknown>;
  const modelName = readField({ record: model, field: "name" });
  const modelFormalism = readField({ record: model, field: "formalism" });
  const modelDisplay = readField({ record: model, field: "display" });
  if (typeof modelName !== "string" || typeof modelFormalism !== "string" || typeof modelDisplay !== "string" || modelFormalism === "" || modelDisplay === "") {
    rejectModelEditorSession({ payload: value, violation: "model must carry a name, a formalism and a display" });
  }
  // The claimed model name is a user formalism under the session
  // owner's own namespace (ADR-0106). The wire form carries the bare
  // name on save; the stored form carries the namespaced name, and a
  // record is parsed again on every resume - so an already-namespaced
  // name under the owner's own namespace passes through unchanged
  // (the roundtrip must be exact), a foreign namespace is refused
  // loudly, and any other shape is rejected as unwritable by the
  // grammar, never silently coerced.
  let claimedName: FormalismName;
  if (isUserFormalismName(modelName)) {
    const segments = splitUserFormalismName(modelName);
    if (segments === null || segments.owner !== subjectNamespace(subject)) {
      rejectModelEditorSession({ payload: value, violation: "model name must live under the session owner's namespace" });
    }
    claimedName = modelName;
  } else if (isBareFormalismName(modelName)) {
    claimedName = userFormalismName({ owner: subjectNamespace(subject), layer: modelName });
  } else {
    rejectModelEditorSession({ payload: value, violation: "model name must be writable by the grammar" });
  }
  const target: ModelTarget = {
    name: claimedName,
    formalism: modelFormalism,
    display: modelDisplay,
  };
  const elementsRaw = readField({ record, field: "elements" });
  if (!Array.isArray(elementsRaw)) {
    rejectModelEditorSession({ payload: value, violation: "elements must be a JSON array" });
  }
  const elements: ModelElement[] = [];
  const elementIds = new Set<string>();
  for (const raw of elementsRaw) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      rejectModelEditorSession({ payload: value, violation: "each element must be a JSON object" });
    }
    const element = raw as Record<string, unknown>;
    const id = readField({ record: element, field: "id" });
    const type = readField({ record: element, field: "type" });
    if (typeof id !== "string" || id === "" || typeof type !== "string" || type === "") {
      rejectModelEditorSession({ payload: value, violation: "each element must carry a non-empty id and type" });
    }
    if (elementIds.has(id)) {
      rejectModelEditorSession({ payload: value, violation: `duplicate element id: ${id}` });
    }
    elementIds.add(id);
    elements.push({
      id,
      type,
      x: coordinateOf(readField({ record: element, field: "x" }), value, "element x"),
      y: coordinateOf(readField({ record: element, field: "y" }), value, "element y"),
    });
  }
  const arcsRaw = readField({ record, field: "arcs" });
  if (!Array.isArray(arcsRaw)) {
    rejectModelEditorSession({ payload: value, violation: "arcs must be a JSON array" });
  }
  const arcs: ModelArc[] = [];
  const arcIds = new Set<string>();
  for (const raw of arcsRaw) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      rejectModelEditorSession({ payload: value, violation: "each arc must be a JSON object" });
    }
    const arc = raw as Record<string, unknown>;
    const id = readField({ record: arc, field: "id" });
    const type = readField({ record: arc, field: "type" });
    const source = readField({ record: arc, field: "source" });
    const target_ = readField({ record: arc, field: "target" });
    if (typeof id !== "string" || id === "" || typeof type !== "string" || type === "" || typeof source !== "string" || typeof target_ !== "string") {
      rejectModelEditorSession({ payload: value, violation: "each arc must carry a non-empty id, type, source and target" });
    }
    if (arcIds.has(id)) {
      rejectModelEditorSession({ payload: value, violation: `duplicate arc id: ${id}` });
    }
    arcIds.add(id);
    if (!elementIds.has(source) || !elementIds.has(target_)) {
      rejectModelEditorSession({ payload: value, violation: `arc ${id} references an unplaced element` });
    }
    const waypointsRaw = readField({ record: arc, field: "waypoints" });
    if (!Array.isArray(waypointsRaw)) {
      rejectModelEditorSession({ payload: value, violation: "waypoints must be a JSON array" });
    }
    const waypoints: ModelWaypoint[] = [];
    for (const waypointRaw of waypointsRaw) {
      if (typeof waypointRaw !== "object" || waypointRaw === null || Array.isArray(waypointRaw)) {
        rejectModelEditorSession({ payload: value, violation: "each waypoint must be a JSON object" });
      }
      const waypoint = waypointRaw as Record<string, unknown>;
      waypoints.push({
        x: coordinateOf(readField({ record: waypoint, field: "x" }), value, "waypoint x"),
        y: coordinateOf(readField({ record: waypoint, field: "y" }), value, "waypoint y"),
      });
    }
    arcs.push({ id, type, source, target: target_, waypoints });
  }
  const updatedAt = readField({ record, field: "updated_at" });
  if (typeof updatedAt !== "string" || !ISO_TIMESTAMP_PATTERN.test(updatedAt) || Number.isNaN(Date.parse(updatedAt))) {
    rejectModelEditorSession({ payload: value, violation: "updated_at must be an ISO 8601 UTC timestamp" });
  }
  return {
    schemaVersion: MODEL_EDITOR_SESSION_SCHEMA_VERSION,
    subject,
    version,
    model: target,
    elements,
    arcs,
    updatedAt,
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
