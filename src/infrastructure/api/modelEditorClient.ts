import type { BaseUrl } from "../../models/url.ts";
import { ModelEditorSessionError } from "../../services/modelEditorSession.ts";
import type { ModelEditorSessionPort, ModelEditorSessionView } from "../../services/modelEditorSession.ts";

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

/** One bounded JSON fetch: the timeout aborts, the typed error carries the reason. */
async function boundedFetchJson(options: { readonly url: string; readonly method: string; readonly body?: string }): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(options.url, {
      method: options.method,
      headers: { accept: "application/json", ...(options.body === undefined ? {} : { "content-type": "application/json" }) },
      body: options.body,
      signal: controller.signal,
    });
    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as { error?: unknown; session?: unknown } | null;
      throw new ModelEditorSessionError(`model editor session request failed with status ${response.status}`, {
        status: response.status,
        session: payload !== null && isSessionView(payload.session) ? payload.session : undefined,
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

/** Narrows one unknown payload into the session view; a malformed answer is a typed error, never a silent skip. */
function isSessionView(value: unknown): value is ModelEditorSessionView {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const view = value as Record<string, unknown>;
  return typeof view.version === "number" && typeof view.model === "object" && view.model !== null;
}

/** Narrows the resume answer into the view, or null when the answer says nothing is stored. */
function sessionViewOf(payload: unknown): ModelEditorSessionView | null {
  if (!isSessionView(payload)) {
    throw new ModelEditorSessionError("model editor session payload does not match the domain type");
  }
  return payload;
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
        if (error instanceof ModelEditorSessionError && error.status === 404) {
          return null;
        }
        throw error;
      }
    },
    async save(state, baseVersion): Promise<ModelEditorSessionView> {
      const body = JSON.stringify({
        base_version: baseVersion,
        model: state.model,
        elements: state.elements,
        arcs: state.arcs,
      });
      return sessionViewOf(await boundedFetchJson({ url: `${baseUrl}${MODEL_EDITOR_SESSION_ENDPOINT_PATH}`, method: "PUT", body }));
    },
    async close(): Promise<boolean> {
      const payload = (await boundedFetchJson({ url: `${baseUrl}${MODEL_EDITOR_SESSION_ENDPOINT_PATH}`, method: "DELETE" })) as { closed?: unknown };
      return payload !== null && typeof payload === "object" && payload.closed === true;
    },
  };
}
