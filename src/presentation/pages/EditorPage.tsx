import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactElement } from "react";
import type { TFunction } from "i18next";
import { logEvent } from "../../infrastructure/logging.ts";
import type { WorkshopCorpus } from "../../infrastructure/corpus.ts";
import type { AuthState } from "../../models/auth.ts";
import { addElement, canvasVerdictsOf, displayCandidatesOf, paletteOf } from "../../models/modelCanvas.ts";
import type { CanvasState, CanvasVerdict } from "../../models/modelCanvas.ts";
import type { ModelEditorSessionPort, ModelEditorSessionView } from "../../services/modelEditorSession.ts";
import { ModelEditorSessionError } from "../../services/modelEditorSession.ts";
import { asCanvasArcId, asCanvasElementId } from "../../domain/identifiers.ts";
import { asFormalismName } from "../../domain/formalismNames.ts";
import { useAppTranslation } from "../i18n.ts";
import { LoadingState } from "../LoadingState.tsx";
import { CanvasSvg } from "../editor/EditorCanvas.tsx";
import type { ArcTool, DragState } from "../editor/EditorCanvas.tsx";
import { PalettePanel } from "../editor/EditorPalette.tsx";
import { NewModelForm } from "../editor/NewModelForm.tsx";
import type { NewModelDraft } from "../editor/NewModelForm.tsx";

// The graphical model editor (item 41, original #198, #218 to #221):
// the second main tab's own page. The palette lists EXACTLY the
// chosen formalism's declared glyphs (the display formalism's own
// declaration - shapes, not names, no foreign elements); the
// elements drag on the canvas; the arcs carry inflection points
// added by a click on the canvas with an arc selected; the canvas
// takes the full width. The session is server-side and resumable
// (the optimistic save of the contract), every wait bounded, and a
// 401 shows the sign-in prompt instead of an infinite spinner
// (original #198's fix). The validation is measured off the canvas
// and announced in the live region - the streamed validation of the
// original is a local read here (the same process), the
// accessibility contract is the live region itself.

/** The debounce of the optimistic autosave, in milliseconds. */
const AUTOSAVE_DELAY_MS = 800;

/** The palette placement grid: entries land column-major on a fixed grid of PALETTE_GRID_COLUMNS columns and PALETTE_GRID_ROWS rows. */
const PALETTE_GRID_COLUMNS = 6;
const PALETTE_GRID_ROWS = 3;
const PALETTE_GRID_ORIGIN_X = 160;
const PALETTE_GRID_ORIGIN_Y = 120;
const PALETTE_GRID_STEP_X = 120;
const PALETTE_GRID_STEP_Y = 90;

/** The load state of the editor page. */
type EditorStatus = "loading" | "sign-in" | "new" | "editing" | "error";

/** Props of the EditorPage component. */
export interface EditorPageProps {
  readonly auth: AuthState;
  readonly corpus: WorkshopCorpus;
  readonly session: ModelEditorSessionPort;
}

/** Maps one measured canvas verdict to its live-region text, exhaustively over the verdict kinds. */
function verdictTextOf(options: { readonly verdict: CanvasVerdict; readonly elements: number; readonly arcs: number; readonly t: TFunction }): string {
  const { verdict, elements, arcs, t } = options;
  switch (verdict.kind) {
    case "valid":
      return t("editor.verdict.valid", { elements, arcs });
    case "empty":
      return t("editor.verdict.empty");
    case "unknown-type":
      return t("editor.verdict.unknown-type", { type: verdict.detail ?? "" });
    case "arc-missing-ends":
      return t("editor.verdict.arc-missing-ends", { id: verdict.detail ?? "" });
    default: {
      const unhandled: never = verdict.kind;
      throw new Error(`unhandled canvas verdict kind: ${String(unhandled)}`);
    }
  }
}

/** The live-region text of the canvas's measured verdicts, joined. */
function announcementTextOf(options: { readonly canvas: CanvasState; readonly verdicts: readonly CanvasVerdict[]; readonly t: TFunction }): string {
  const { canvas, verdicts, t } = options;
  return verdicts.map((verdict) => verdictTextOf({ verdict, elements: canvas.elements.length, arcs: canvas.arcs.length, t })).join(" ");
}

/** The placement of the next palette element on the fixed grid. */
function placementOf(options: { readonly canvas: CanvasState }): { x: number; y: number } {
  const index = options.canvas.elements.length % PALETTE_GRID_COLUMNS;
  return {
    x: PALETTE_GRID_ORIGIN_X + index * PALETTE_GRID_STEP_X,
    y: PALETTE_GRID_ORIGIN_Y + (index % PALETTE_GRID_ROWS) * PALETTE_GRID_STEP_Y,
  };
}

/** Maps the canvas state to the save body's view shape, branding the identifiers at the boundary. */
function saveStateOf(options: { readonly state: CanvasState }): Omit<ModelEditorSessionView, "version"> {
  const state = options.state;
  return {
    model: { name: asFormalismName(state.model.name), formalism: asFormalismName(state.model.formalism), display: asFormalismName(state.model.display) },
    elements: state.elements.map((element) => ({ ...element, id: asCanvasElementId(element.id) })),
    arcs: state.arcs.map((arc) => ({ ...arc, id: asCanvasArcId(arc.id), source: asCanvasElementId(arc.source), target: asCanvasElementId(arc.target) })),
  };
}

/** The 401 of a failed session call is the sign-in prompt (original #198's fix); anything else is the error state. */
function statusOfError(options: { readonly error: unknown }): EditorStatus {
  const error = options.error;
  if (error instanceof ModelEditorSessionError && error.status === 401) {
    return "sign-in";
  }
  logEvent({ level: "ERROR", event: "editor.session.failed", fields: { cause: String(error) } });
  return "error";
}

/** Resumes the server-side session once per identity: sign-in, loading, the resumed canvas, or the typed error's status. */
function useResumeSession(options: {
  readonly auth: AuthState;
  readonly session: ModelEditorSessionPort;
  readonly onStatus: (status: EditorStatus) => void;
  readonly onResumed: (view: ModelEditorSessionView) => void;
}): void {
  const { auth, session, onStatus, onResumed } = options;
  useEffect(() => {
    let cancelled = false;
    if (auth.kind !== "authenticated") {
      onStatus("sign-in");
      return;
    }
    logEvent({ level: "DEBUG", event: "editor.session.resume", fields: { authKind: auth.kind } });
    onStatus("loading");
    session
      .resume()
      .then((view) => {
        if (cancelled) {
          return;
        }
        if (view === null) {
          logEvent({ level: "DEBUG", event: "editor.session.empty", fields: {} });
          onStatus("new");
          return;
        }
        logEvent({ level: "DEBUG", event: "editor.session.resumed", fields: { version: view.version, elements: view.elements.length, arcs: view.arcs.length } });
        onResumed(view);
        onStatus("editing");
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          onStatus(statusOfError({ error }));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [auth.kind, session, onStatus, onResumed]);
}

/** The optimistic autosave: every committed edit schedules one bounded save; a 409 answers the winner and the canvas follows it. */
function useAutosave(options: {
  readonly status: EditorStatus;
  readonly canvas: CanvasState | null;
  readonly baseVersion: number;
  readonly session: ModelEditorSessionPort;
  readonly onSaved: (view: ModelEditorSessionView) => void;
  readonly onConflict: (winner: ModelEditorSessionView) => void;
  readonly onError: (error: unknown) => void;
}): void {
  const { status, canvas, baseVersion, session, onSaved, onConflict, onError } = options;
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    if (status !== "editing" || canvas === null) {
      return;
    }
    if (saveTimer.current !== undefined) {
      clearTimeout(saveTimer.current);
    }
    logEvent({ level: "DEBUG", event: "editor.autosave.scheduled", fields: { base: baseVersion, elements: canvas.elements.length, arcs: canvas.arcs.length } });
    saveTimer.current = setTimeout(() => {
      session
        .save({ state: saveStateOf({ state: canvas }), baseVersion })
        .then(onSaved)
        .catch((error: unknown) => {
          if (error instanceof ModelEditorSessionError && error.status === 409 && error.session !== undefined) {
            logEvent({ level: "DEBUG", event: "editor.autosave.conflict", fields: { base: baseVersion, winner: error.session.version } });
            onConflict(error.session);
            return;
          }
          onError(error);
        });
    }, AUTOSAVE_DELAY_MS);
    return () => {
      if (saveTimer.current !== undefined) {
        clearTimeout(saveTimer.current);
      }
    };
  }, [status, canvas, baseVersion, session, onSaved, onConflict, onError]);
}

/** The editor page: the palette, the canvas, the resumable session. */
export function EditorPage(props: EditorPageProps): ReactElement {
  const { t } = useAppTranslation();
  const [status, setStatus] = useState<EditorStatus>("loading");
  const [canvas, setCanvas] = useState<CanvasState | null>(null);
  const [baseVersion, setBaseVersion] = useState(0);
  const [draft, setDraft] = useState<NewModelDraft>({ name: "", formalism: "", display: "" });
  const [arcTool, setArcTool] = useState<ArcTool | null>(null);
  const [selectedArc, setSelectedArc] = useState<string | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [announcement, setAnnouncement] = useState("");

  const onResumed = useCallback((view: ModelEditorSessionView) => {
    setCanvas({ model: view.model, elements: view.elements, arcs: view.arcs });
    setBaseVersion(view.version);
  }, []);
  useResumeSession({ auth: props.auth, session: props.session, onStatus: setStatus, onResumed });

  const onSaved = useCallback(
    (view: ModelEditorSessionView) => {
      setBaseVersion(view.version);
      setAnnouncement(t("editor.saved", { version: view.version }));
    },
    [t],
  );
  const onConflict = useCallback(
    (winner: ModelEditorSessionView) => {
      setCanvas({ model: winner.model, elements: winner.elements, arcs: winner.arcs });
      setBaseVersion(winner.version);
      setAnnouncement(t("editor.conflict"));
    },
    [t],
  );
  const onAutosaveError = useCallback((error: unknown) => setStatus(statusOfError({ error })), []);
  useAutosave({ status, canvas, baseVersion, session: props.session, onSaved, onConflict, onError: onAutosaveError });

  const inventoryRefines = useMemo(() => {
    const refines: Record<string, readonly string[]> = {};
    for (const layer of props.corpus.inventory.layers) {
      refines[layer.name] = layer.refines;
    }
    return refines;
  }, [props.corpus.inventory.layers]);

  const palette = useMemo(
    () => (canvas === null ? [] : paletteOf({ trees: props.corpus.trees, display: canvas.model.display })),
    [canvas, props.corpus.trees],
  );
  const verdicts = useMemo(
    () => (canvas === null ? [] : canvasVerdictsOf({ state: canvas, declaredTypes: palette.map((entry) => entry.type) })),
    [canvas, palette],
  );
  const announcementText = useMemo(
    () => (canvas === null ? "" : announcementTextOf({ canvas, verdicts, t })),
    [canvas, verdicts, t],
  );

  const displaysOf = useCallback(
    (formalism: string): readonly string[] =>
      displayCandidatesOf({ trees: props.corpus.trees, inventoryRefines, formalism }),
    [props.corpus.trees, inventoryRefines],
  );

  const pickNode = useCallback(
    (type: string) => {
      if (canvas === null) {
        return;
      }
      setCanvas(addElement({ state: canvas, type, ...placementOf({ canvas }) }));
      setAnnouncement(t("editor.palette.placed", { type }));
    },
    [canvas, t],
  );
  const pickConnector = useCallback(
    (type: string) => {
      setArcTool({ type, source: null });
      setAnnouncement(t("editor.palette.pick-source", { type }));
    },
    [t],
  );
  const createModel = useCallback(() => {
    setCanvas({ model: draft, elements: [], arcs: [] });
    setBaseVersion(0);
    setAnnouncement(t("editor.created"));
    setStatus("editing");
  }, [draft, t]);

  if (status === "sign-in" || props.auth.kind !== "authenticated") {
    return (
      <article data-testid="editor-page" className="editor">
        <h1>{t("editor.title")}</h1>
        <p>{t("editor.sign-in-required")}</p>
      </article>
    );
  }
  return (
    <article data-testid="editor-page" className="editor editor--full">
      <h1>{t("editor.title")}</h1>
      <p role="status" aria-live="polite" data-testid="editor-live-region" className="editor__live">
        {announcementText} {announcement}
      </p>
      {status === "loading" ? (
        <LoadingState />
      ) : status === "error" ? (
        <p className="editor__error" data-testid="editor-error">
          {t("editor.error")}
        </p>
      ) : status === "new" ? (
        <NewModelForm draft={draft} onDraftChange={setDraft} layers={props.corpus.inventory.layers} displaysOf={displaysOf} onCreate={createModel} />
      ) : canvas !== null ? (
        <div className="editor__layout">
          <PalettePanel palette={palette} arcTool={arcTool} onPickNode={pickNode} onPickConnector={pickConnector} />
          <CanvasSvg
            canvas={canvas}
            palette={palette}
            arcTool={arcTool}
            selectedArc={selectedArc}
            drag={drag}
            onCanvasChange={setCanvas}
            onSelectArc={setSelectedArc}
            onArcToolChange={setArcTool}
            onDragChange={setDrag}
            onAnnounce={setAnnouncement}
          />
        </div>
      ) : null}
    </article>
  );
}
