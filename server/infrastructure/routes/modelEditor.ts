import { HttpError, InvalidModelEditorSessionRecordError } from "../../models/errors.ts";
import {
  buildModelEditorSessionRecord,
  modelEditorSessionStoreKey,
  modelEditorSessionToJson,
  parseModelEditorSessionRecord,
} from "../../models/modelEditorSessions.ts";
import type { ModelEditorSessionRecord } from "../../models/modelEditorSessions.ts";
import {
  HTTP_STATUS_BAD_REQUEST,
  HTTP_STATUS_CONFLICT,
  HTTP_STATUS_NOT_FOUND,
  HTTP_STATUS_OK,
  HTTP_STATUS_UNAUTHORIZED,
  MAX_BODY_BYTES,
  readJsonBody,
  sendJson,
} from "../http.ts";
import { logEvent } from "../logger.ts";
import type { RouteHandler } from "../router.ts";
import type { RequestAuth } from "../auth/credentials.ts";

// The model-editor-session doors (issue 41, original #198, #218 to
// #221; original ADR-0110's resumable session): one canvas per
// account, stored through the one StateStore and resumable. GET
// answers the session or a truthful 404 (nothing to resume); PUT
// saves under the optimistic protocol - a stale base answers 409
// with the current record, never a silent overwrite; DELETE closes
// the session. All three sit behind the credential middleware:
// an anonymous caller answers 401, and the workshop client shows
// the sign-in prompt instead of an infinite spinner (original
// #198's fix is the client's bounded, visible state - never a
// blocking load). The canvas state is the contract's own shape:
// elements with their positions, arcs with their inflection
// points (original #220), the whole under one version.

/** Throws the 401 of an unresolved identity (defense: protect() resolves or throws first). */
function requireSubject(auth: RequestAuth | undefined): string {
  const subject = auth?.identity.subject;
  if (subject === undefined) {
    throw new HttpError({ status: HTTP_STATUS_UNAUTHORIZED, code: "unauthorized", message: "not signed in" });
  }
  return subject;
}

/** The save body: the incoming session and the optimistic base it was computed from. */
interface SaveBody {
  readonly baseVersion: number;
  readonly model: { readonly name: string; readonly formalism: string; readonly display: string };
  readonly elements: ReadonlyArray<Readonly<{ id: string; type: string; x: number; y: number }>>;
  readonly arcs: ReadonlyArray<Readonly<{ id: string; type: string; source: string; target: string; waypoints: ReadonlyArray<Readonly<{ x: number; y: number }>> }>>;
}

/**
 * Shape-validates the save body: the optimistic base and the canvas
 * state, everything the contract revalidates on the way in.
 */
function parseSaveBody(payload: unknown): SaveBody {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    throw new HttpError({ status: HTTP_STATUS_BAD_REQUEST, code: "invalid-editor-session", message: "the body must be a JSON object" });
  }
  // Justification: typeof and the null/array checks above narrow to a record.
  const body = payload as Record<string, unknown>;
  const baseVersion = body.base_version;
  if (typeof baseVersion !== "number" || !Number.isInteger(baseVersion) || baseVersion < 0) {
    throw new HttpError({ status: HTTP_STATUS_BAD_REQUEST, code: "invalid-editor-session", message: "base_version must be a non-negative integer" });
  }
  const model = body.model;
  if (typeof model !== "object" || model === null || Array.isArray(model)) {
    throw new HttpError({ status: HTTP_STATUS_BAD_REQUEST, code: "invalid-editor-session", message: "model must be a JSON object" });
  }
  const modelRecord = model as Record<string, unknown>;
  if (typeof modelRecord.name !== "string" || typeof modelRecord.formalism !== "string" || typeof modelRecord.display !== "string") {
    throw new HttpError({ status: HTTP_STATUS_BAD_REQUEST, code: "invalid-editor-session", message: "model must carry a name, a formalism and a display" });
  }
  if (!Array.isArray(body.elements) || !Array.isArray(body.arcs)) {
    throw new HttpError({ status: HTTP_STATUS_BAD_REQUEST, code: "invalid-editor-session", message: "elements and arcs must be JSON arrays" });
  }
  // Justification: Array.isArray narrows to an array; each entry's
  // shape is revalidated by parseModelEditorSessionRecord on the way
  // into the store, never trusted from this cast.
  return {
    baseVersion,
    model: { name: modelRecord.name, formalism: modelRecord.formalism, display: modelRecord.display },
    elements: body.elements as SaveBody["elements"],
    arcs: body.arcs as SaveBody["arcs"],
  };
}

/** Fields of createModelEditorRoutes. */
export interface CreateModelEditorRoutesOptions {
  /** The instant of the save, injected for the record's updated_at. */
  readonly now: () => string;
}

/** Creates the model-editor-session doors of issue 41. */
export function createModelEditorRoutes(options: CreateModelEditorRoutesOptions): {
  readonly resume: RouteHandler;
  readonly save: RouteHandler;
  readonly close: RouteHandler;
} {
  const { now } = options;
  const resume: RouteHandler = async ({ response, context, auth }) => {
    logEvent({ level: "DEBUG", event: "editor.model.resume", fields: { method: "GET" } });
    const subject = requireSubject(auth);
    const raw = await context.store.get(modelEditorSessionStoreKey({ subject }));
    if (raw === undefined) {
      // Nothing to resume: a truthful 404, never an invented session.
      throw new HttpError({ status: HTTP_STATUS_NOT_FOUND, code: "not-found", message: "no model editor session to resume" });
    }
    const record = parseModelEditorSessionRecord(raw);
    // The account subject of an access-code account embeds the code hash - never logged.
    logEvent({ level: "DEBUG", event: "editor.model.resumed", fields: { elements: record.elements.length, arcs: record.arcs.length } });
    sendJson({ response, status: HTTP_STATUS_OK, payload: modelEditorSessionToJson(record) });
  };
  const save: RouteHandler = async ({ request, response, context, auth }) => {
    logEvent({ level: "DEBUG", event: "editor.model.save", fields: { method: "PUT" } });
    const subject = requireSubject(auth);
    const body = parseSaveBody(await readJsonBody({ request, limitBytes: MAX_BODY_BYTES }));
    const storedRaw = await context.store.get(modelEditorSessionStoreKey({ subject }));
    let stored: ModelEditorSessionRecord | null = null;
    if (storedRaw !== undefined) {
      try {
        stored = parseModelEditorSessionRecord(storedRaw);
      } catch (error) {
        if (error instanceof InvalidModelEditorSessionRecordError) {
          // A corrupt stored record is a loud failure, never a silent reset.
          throw error;
        }
        throw error;
      }
    }
    if (stored !== null && stored.version !== body.baseVersion) {
      // The optimistic protocol: a stale base answers the current
      // record, the client decides; never a silent overwrite.
      // The account subject of an access-code account embeds the code hash - never logged.
      logEvent({ level: "DEBUG", event: "editor.model.conflict", fields: { base: body.baseVersion, current: stored.version } });
      sendJson({ response, status: HTTP_STATUS_CONFLICT, payload: { error: { code: "editor-session-conflict", message: "the session moved under you" }, session: modelEditorSessionToJson(stored) } });
      return;
    }
    const nextVersion = (stored?.version ?? 0) + 1;
    let record: ModelEditorSessionRecord;
    try {
      record = buildModelEditorSessionRecord({
        subject,
        version: nextVersion,
        model: body.model,
        elements: body.elements,
        arcs: body.arcs,
        updatedAt: now(),
      });
    } catch (error) {
      if (error instanceof InvalidModelEditorSessionRecordError) {
        // The contract's own refusal is the door's 400: the canvas
        // state (duplicate ids, an arc referencing an unplaced
        // element) is stated as what it is.
        throw new HttpError({ status: HTTP_STATUS_BAD_REQUEST, code: "invalid-editor-session", message: `the canvas state is refused: ${error.violation}` });
      }
      throw error;
    }
    await context.store.set({ key: modelEditorSessionStoreKey({ subject }), value: modelEditorSessionToJson(record) });
    // The account subject of an access-code account embeds the code hash - never logged.
    logEvent({ level: "INFO", event: "editor.model.saved", fields: { version: record.version, elements: record.elements.length, arcs: record.arcs.length } });
    sendJson({ response, status: HTTP_STATUS_OK, payload: modelEditorSessionToJson(record) });
  };
  const close: RouteHandler = async ({ response, context, auth }) => {
    logEvent({ level: "DEBUG", event: "editor.model.close", fields: { method: "DELETE" } });
    const subject = requireSubject(auth);
    const existed = await context.store.delete(modelEditorSessionStoreKey({ subject }));
    if (!existed) {
      throw new HttpError({ status: HTTP_STATUS_NOT_FOUND, code: "not-found", message: "no model editor session to close" });
    }
    // The account subject of an access-code account embeds the code hash - never logged.
    logEvent({ level: "INFO", event: "editor.model.closed", fields: {} });
    sendJson({ response, status: HTTP_STATUS_OK, payload: { closed: true } });
  };
  return { resume, save, close };
}
