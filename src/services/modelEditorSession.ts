// The model-editor session port (item 41, original #198, #218 to
// #221): where the resumable canvas comes from and goes to. The I/O
// lives in infrastructure behind this interface; the typed error
// carries the HTTP status so the page can show the sign-in prompt
// on a 401 (never an infinite spinner - the original's fix), the
// conflict on a 409, and the honest not-found on a 404 (nothing to
// resume: the new-model form).

import type { CanvasArcId, CanvasElementId } from "../domain/identifiers.ts";
import type { FormalismName } from "../domain/formalismNames.ts";

/** One placed element of the canvas, as the wire carries it (the server contract's own shape). */
export interface ModelEditorSessionElementView {
  readonly id: CanvasElementId;
  readonly type: string;
  readonly x: number;
  readonly y: number;
}

/** One arc of the canvas, as the wire carries it: its two element ends and its ordered waypoints. */
export interface ModelEditorSessionArcView {
  readonly id: CanvasArcId;
  readonly type: string;
  readonly source: CanvasElementId;
  readonly target: CanvasElementId;
  readonly waypoints: ReadonlyArray<Readonly<{ x: number; y: number }>>;
}

/** The canvas state as the wire carries it (the server contract's own shape). */
export interface ModelEditorSessionView {
  readonly version: number;
  readonly model: Readonly<{ name: FormalismName; formalism: FormalismName; display: FormalismName }>;
  readonly elements: ReadonlyArray<ModelEditorSessionElementView>;
  readonly arcs: ReadonlyArray<ModelEditorSessionArcView>;
}

/** Transport-agnostic resumable model-editor session. */
export interface ModelEditorSessionPort {
  /** The account's session, null when there is nothing to resume (a 404, not an error). */
  resume(): Promise<ModelEditorSessionView | null>;
  /**
   * Saves the canvas under the optimistic base; resolves with the
   * stored session, or rejects with ModelEditorSessionError (status
   * 409) carrying the winning session on a conflict.
   */
  save(options: { readonly state: Omit<ModelEditorSessionView, "version">; readonly baseVersion: number }): Promise<ModelEditorSessionView>;
  /** Closes the session; resolves with whether one existed. */
  close(): Promise<boolean>;
}

/** Typed error of the model-editor session port; the cause chain is preserved. */
export class ModelEditorSessionError extends Error {
  /** The HTTP status of the failed answer, when known. */
  readonly status: number | undefined;

  /** The winning session of a 409 conflict, when known. */
  readonly session: ModelEditorSessionView | undefined;

  /** @param message log message; @param options optional status, session and cause */
  constructor(message: string, options?: { cause?: unknown; status?: number; session?: ModelEditorSessionView }) {
    super(message, options);
    this.name = "ModelEditorSessionError";
    this.status = options?.status;
    this.session = options?.session;
  }
}
