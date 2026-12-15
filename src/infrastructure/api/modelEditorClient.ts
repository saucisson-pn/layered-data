import { asCanvasArcId, asCanvasElementId } from "../../domain/identifiers.ts";
import type { BaseUrl } from "../../models/url.ts";
import { isFormalismName, isUserFormalismName } from "../../domain/formalismNames.ts";
import { ModelEditorSessionError } from "../../services/modelEditorSession.ts";
import type {
  ModelEditorSessionArcView,
  ModelEditorSessionElementView,
  ModelEditorSessionPort,
  ModelEditorSessionView,
} from "../../services/modelEditorSession.ts";

// The fetch-based model-editor-session client (item 41, original
// #198): the three doors of the server contract, every wait bounded
// by an AbortController timeout. A 401 answers the typed error the
// page renders as the sign-in prompt (the fix the original shipped:
// the access form, never an infinite load); a 409 carries the
// winning session of the conflict; a 404 on the resume is an empty
// answer, not an error - nothing to resume is the new-model state.

/** Path of the model-editor session doors, shared with the server route table. */
export const MODEL_EDITOR_SESSION_ENDPOINT_PATH = "/api/model-editor-session";

/** The bound of one API wait, in milliseconds (original #200's bounded waits). */
const FETCH_TIMEOUT_MS = 8000;

/** The status of an empty resume answer: nothing to resume is the new-model state, not an error. */
const HTTP_STATUS_NOT_FOUND = 404;

/** One bounded JSON fetch: the timeout aborts, the typed error carries the reason. */
async function boundedFetchJson(options: { readonly url: string; readonly method: string; readonly body?: string }): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(options.url, {
      method: options.method,
      headers: { accept: "application/json", ...(options.body === undefined ? {} : { "content-type": "application/json" }) },
      ...(options.body === undefined ? {} : { body: options.body }),
      signal: controller.signal,
    });
    if (!response.ok) {
      // Justification: response.json() is any, and the catch corridor means the value is parsed JSON or null; both fields are re-narrowed as unknown below.
      const payload = (await response.json().catch(() => null)) as { error?: unknown; session?: unknown } | null;
      const session = payload === null ? undefined : optionalSessionOf(payload.session);
      throw new ModelEditorSessionError(`model editor session request failed with status ${response.status}`, {
        status: response.status,
        ...(session === undefined ? {} : { session }),
      });
    }
    return (await response.json()) as unknown;
  } catch (error) {
    if (error instanceof ModelEditorSessionError) {
      throw error;
    }
    throw new ModelEditorSessionError(`model editor session request failed: ${String(error instanceof Error ? error.message : error)}`, { cause: error });
  } finally {
    clearTimeout(timer);
  }
}

/** Narrows one wire element into the view's element shape, branding its id. */
function elementViewOf(value: unknown): ModelEditorSessionElementView {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ModelEditorSessionError("model editor session payload does not match the domain type");
  }
  // Justification: the checks above narrow the value to a record.
  const element = value as Record<string, unknown>;
  if (typeof element.id !== "string" || element.id === "" || typeof element.type !== "string" || typeof element.x !== "number" || typeof element.y !== "number") {
    throw new ModelEditorSessionError("model editor session payload does not match the domain type");
  }
  return { id: asCanvasElementId(element.id), type: element.type, x: element.x, y: element.y };
}

/** Narrows one wire waypoint into the view's waypoint shape: finite coordinates. */
function waypointViewOf(value: unknown): Readonly<{ x: number; y: number }> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ModelEditorSessionError("model editor session payload does not match the domain type");
  }
  // Justification: the checks above narrow the value to a record.
  const waypoint = value as Record<string, unknown>;
  if (typeof waypoint.x !== "number" || typeof waypoint.y !== "number") {
    throw new ModelEditorSessionError("model editor session payload does not match the domain type");
  }
  return { x: waypoint.x, y: waypoint.y };
}

/** Narrows one wire arc into the view's arc shape, branding its id and its two ends. */
function arcViewOf(value: unknown): ModelEditorSessionArcView {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ModelEditorSessionError("model editor session payload does not match the domain type");
  }
  // Justification: the checks above narrow the value to a record.
  const arc = value as Record<string, unknown>;
  if (typeof arc.id !== "string" || arc.id === "" || typeof arc.type !== "string" || typeof arc.source !== "string" || typeof arc.target !== "string" || !Array.isArray(arc.waypoints)) {
    throw new ModelEditorSessionError("model editor session payload does not match the domain type");
  }
  return {
    id: asCanvasArcId(arc.id),
    type: arc.type,
    source: asCanvasElementId(arc.source),
    target: asCanvasElementId(arc.target),
    waypoints: arc.waypoints.map(waypointViewOf),
  };
}

/** Narrows one wire model into the view's model shape: a user formalism name and the chosen formalisms. */
function modelViewOf(value: unknown): ModelEditorSessionView["model"] {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ModelEditorSessionError("model editor session payload does not match the domain type");
  }
  // Justification: the checks above narrow the value to a record.
  const modelRecord = value as Record<string, unknown>;
  const name = modelRecord.name;
  const formalism = modelRecord.formalism;
  const display = modelRecord.display;
  if (!isUserFormalismName(name) || !isFormalismName(formalism) || !isFormalismName(display)) {
    throw new ModelEditorSessionError("model editor session payload does not match the domain type");
  }
  return { name, formalism, display };
}

/** Narrows one unknown payload into the session view, branding the identifiers; a malformed answer is a typed error, never a silent skip. */
function sessionViewOf(payload: unknown): ModelEditorSessionView {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    throw new ModelEditorSessionError("model editor session payload does not match the domain type");
  }
  // Justification: the checks above narrow the payload to a record.
  const record = payload as Record<string, unknown>;
  if (typeof record.version !== "number" || !Array.isArray(record.elements) || !Array.isArray(record.arcs)) {
    throw new ModelEditorSessionError("model editor session payload does not match the domain type");
  }
  return {
    version: record.version,
    model: modelViewOf(record.model),
    elements: record.elements.map(elementViewOf),
    arcs: record.arcs.map(arcViewOf),
  };
}

/** Narrows the optional winning session of a 409 payload; a malformed one is simply absent. */
function optionalSessionOf(payload: unknown): ModelEditorSessionView | undefined {
  try {
    return sessionViewOf(payload);
  } catch (error) {
    if (error instanceof ModelEditorSessionError) {
      return undefined;
    }
    throw error;
  }
}

/**
 * Builds the fetch-based ModelEditorSessionPort against a validated
 * base URL: the resume (a 404 answering null), the optimistic save
 * (the conflict's winning session on the typed error), and the
 * close.
 */
export function createModelEditorClient(options: { readonly baseUrl: BaseUrl }): ModelEditorSessionPort {
  const { baseUrl } = options;
  return {
    async resume(): Promise<ModelEditorSessionView | null> {
      try {
        return sessionViewOf(await boundedFetchJson({ url: `${baseUrl}${MODEL_EDITOR_SESSION_ENDPOINT_PATH}`, method: "GET" }));
      } catch (error) {
        if (error instanceof ModelEditorSessionError && error.status === HTTP_STATUS_NOT_FOUND) {
          return null;
        }
        throw error;
      }
    },
    async save({ state, baseVersion }): Promise<ModelEditorSessionView> {
      const body = JSON.stringify({
        base_version: baseVersion,
        model: state.model,
        elements: state.elements,
        arcs: state.arcs,
      });
      return sessionViewOf(await boundedFetchJson({ url: `${baseUrl}${MODEL_EDITOR_SESSION_ENDPOINT_PATH}`, method: "PUT", body }));
    },
    async close(): Promise<boolean> {
      const payload: unknown = await boundedFetchJson({ url: `${baseUrl}${MODEL_EDITOR_SESSION_ENDPOINT_PATH}`, method: "DELETE" });
      if (typeof payload !== "object" || payload === null) {
        return false;
      }
      // Justification: typeof and the null check narrow the payload to a record.
      const record = payload as Record<string, unknown>;
      return record.closed === true;
    },
  };
}
