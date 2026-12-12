import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactElement, PointerEvent as ReactPointerEvent, KeyboardEvent as ReactKeyboardEvent } from "react";
import { logEvent } from "../../infrastructure/logging.ts";
import type { WorkshopCorpus } from "../../infrastructure/corpus.ts";
import type { AuthState } from "../../models/auth.ts";
import {
  addArc,
  addElement,
  addWaypoint,
  arcMidpointOf,
  canvasVerdictsOf,
  displayCandidatesOf,
  moveElement,
  paletteOf,
} from "../../models/modelCanvas.ts";
import type { CanvasState, PaletteEntry } from "../../models/modelCanvas.ts";
import type { ModelEditorSessionPort, ModelEditorSessionView } from "../../services/modelEditorSession.ts";
import { ModelEditorSessionError } from "../../services/modelEditorSession.ts";
import { useAppTranslation } from "../i18n.ts";
import { LoadingState } from "../LoadingState.tsx";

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

/** The canvas's fixed coordinate space; the SVG scales to the page width. */
const CANVAS_WIDTH = 1100;
const CANVAS_HEIGHT = 520;

/** The debounce of the optimistic autosave, in milliseconds. */
const AUTOSAVE_DELAY_MS = 800;

/** The load state of the editor page. */
type EditorStatus = "loading" | "sign-in" | "new" | "editing" | "error";

/** Props of the EditorPage component. */
export interface EditorPageProps {
  readonly auth: AuthState;
  readonly corpus: WorkshopCorpus;
  readonly session: ModelEditorSessionPort;
}

/** The new-model form's state. */
interface NewModelDraft {
  readonly name: string;
  readonly formalism: string;
  readonly display: string;
}

/** The editor page: the palette, the canvas, the resumable session. */
export function EditorPage(props: EditorPageProps): ReactElement {
  const { t } = useAppTranslation();
  const [status, setStatus] = useState<EditorStatus>("loading");
  const [canvas, setCanvas] = useState<CanvasState | null>(null);
  const [baseVersion, setBaseVersion] = useState(0);
  const [draft, setDraft] = useState<NewModelDraft>({ name: "", formalism: "", display: "" });
  const [arcTool, setArcTool] = useState<{ readonly type: string; readonly source: string | null } | null>(null);
  const [selectedArc, setSelectedArc] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ readonly id: string; readonly dx: number; readonly dy: number } | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const statusOfError = useCallback((error: unknown): EditorStatus => {
    if (error instanceof ModelEditorSessionError && error.status === 401) {
      // Original #198's fix: the 401 shows the sign-in prompt, never an infinite spinner.
      return "sign-in";
    }
    logEvent({ level: "ERROR", event: "editor.session.failed", fields: { cause: String(error) } });
    return "error";
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (props.auth.kind !== "authenticated") {
      setStatus("sign-in");
      return;
    }
    setStatus("loading");
    props.session
      .resume()
      .then((view) => {
        if (cancelled) {
          return;
        }
        if (view === null) {
          setStatus("new");
          return;
        }
        setCanvas({ model: view.model, elements: view.elements, arcs: view.arcs });
        setBaseVersion(view.version);
        setStatus("editing");
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setStatus(statusOfError(error));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [props.auth.kind, props.session, statusOfError]);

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
  const announcementText = useMemo(() => {
    if (canvas === null) {
      return "";
    }
    if (verdicts.length === 1 && verdicts[0]?.kind === "valid") {
      return t("editor.verdict.valid", { elements: canvas.elements.length, arcs: canvas.arcs.length });
    }
    if (verdicts.length === 1 && verdicts[0]?.kind === "empty") {
      return t("editor.verdict.empty");
    }
    return verdicts
      .map((verdict) => {
        if (verdict.kind === "unknown-type") {
          return t("editor.verdict.unknown-type", { type: verdict.detail ?? "" });
        }
        return t("editor.verdict.arc-missing-ends", { id: verdict.detail ?? "" });
      })
      .join(" ");
  }, [canvas, verdicts, t]);

  // The optimistic autosave: every committed edit schedules one
  // bounded save; a 409 answers the winner and the canvas follows it.
  useEffect(() => {
    if (status !== "editing" || canvas === null) {
      return;
    }
    if (saveTimer.current !== undefined) {
      clearTimeout(saveTimer.current);
    }
    saveTimer.current = setTimeout(() => {
      props.session
        .save({ model: canvas.model, elements: canvas.elements, arcs: canvas.arcs }, baseVersion)
        .then((view: ModelEditorSessionView) => {
          setBaseVersion(view.version);
          setAnnouncement(t("editor.saved", { version: view.version }));
        })
        .catch((error: unknown) => {
          if (error instanceof ModelEditorSessionError && error.status === 409 && error.session !== undefined) {
            setCanvas({ model: error.session.model, elements: error.session.elements, arcs: error.session.arcs });
            setBaseVersion(error.session.version);
            setAnnouncement(t("editor.conflict"));
            return;
          }
          setStatus(statusOfError(error));
        });
    }, AUTOSAVE_DELAY_MS);
    return () => {
      if (saveTimer.current !== undefined) {
        clearTimeout(saveTimer.current);
      }
    };
  }, [canvas, baseVersion, status, props.session, statusOfError, t]);

  const displaysOf = useCallback(
    (formalism: string): readonly string[] =>
      displayCandidatesOf({ trees: props.corpus.trees, inventoryRefines, formalism }),
    [props.corpus.trees, inventoryRefines],
  );

  const svgPoint = (event: ReactPointerEvent<SVGSVGElement>): { x: number; y: number } => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - bounds.left) / bounds.width) * CANVAS_WIDTH;
    const y = ((event.clientY - bounds.top) / bounds.height) * CANVAS_HEIGHT;
    return { x, y };
  };

  // The element-pick logic, shared by the pointer path and the
  // keyboard path (item 42): with the connector tool armed the pick
  // wires the arc (source first, then target); without it the pick
  // starts the drag for the pointer and does nothing for the keyboard.
  const pickElement = (elementId: string): void => {
    if (arcTool === null) {
      return;
    }
    if (arcTool.source === null) {
      setArcTool({ ...arcTool, source: elementId });
      setAnnouncement(t("editor.palette.pick-target", { type: arcTool.type }));
      return;
    }
    setCanvas(addArc({ state: canvas, type: arcTool.type, source: arcTool.source, target: elementId }));
    setAnnouncement(t("editor.arc-added", { type: arcTool.type }));
    setArcTool(null);
  };

  // The keyboard drag of one focused element (item 42): the arrow
  // keys move it by the step, the live region announces the move -
  // the same moveElement op the pointer drag commits.
  const nudgeElement = (element: { readonly id: string; readonly x: number; readonly y: number }, event: ReactKeyboardEvent<SVGGElement>): void => {
    const step = 10;
    const moves: Readonly<Record<string, [number, number]>> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const delta = moves[event.key];
    if (delta === undefined) {
      return;
    }
    event.preventDefault();
    setCanvas(moveElement({ state: canvas, id: element.id, x: element.x + delta[0], y: element.y + delta[1] }));
    setAnnouncement(t("editor.moved", { id: element.id }));
  };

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
        <form
          className="editor__new"
          onSubmit={(event) => {
            event.preventDefault();
            setCanvas({ model: draft, elements: [], arcs: [] });
            setBaseVersion(0);
            setAnnouncement(t("editor.created"));
            setStatus("editing");
          }}
        >
          <h2>{t("editor.new.title")}</h2>
          <label htmlFor="editor-model-name">{t("editor.new.name")}</label>
          <input
            id="editor-model-name"
            value={draft.name}
            onChange={(event) => setDraft({ ...draft, name: event.target.value })}
            placeholder={t("editor.new.name-placeholder")}
            required
          />
          <label htmlFor="editor-model-formalism">{t("editor.new.formalism")}</label>
          <select
            id="editor-model-formalism"
            value={draft.formalism}
            onChange={(event) => setDraft({ ...draft, formalism: event.target.value, display: "" })}
            required
          >
            <option value="">—</option>
            {props.corpus.inventory.layers
              .filter((layer) => !layer.name.startsWith("@"))
              .map((layer) => (
                <option key={layer.name} value={layer.name}>
                  {layer.name}
                </option>
              ))}
          </select>
          <label htmlFor="editor-model-display">{t("editor.new.display")}</label>
          <select
            id="editor-model-display"
            value={draft.display}
            onChange={(event) => setDraft({ ...draft, display: event.target.value })}
            required
          >
            <option value="">—</option>
            {displaysOf(draft.formalism).map((display) => (
              <option key={display} value={display}>
                {display}
              </option>
            ))}
          </select>
          <button type="submit" className="editor__new-submit">
            {t("editor.new.create")}
          </button>
        </form>
      ) : canvas !== null ? (
        <div className="editor__layout">
          <aside className="editor__palette" aria-label={t("editor.palette.title")}>
            <h2>{t("editor.palette.title")}</h2>
            {palette.length === 0 ? (
              <p className="editor__palette-empty">{t("editor.palette.empty")}</p>
            ) : (
              palette.map((entry) => (
                <PaletteButton
                  key={entry.type}
                  entry={entry}
                  onPickNode={() => {
                    const index = canvas.elements.length % 6;
                    setCanvas(addElement({ state: canvas, type: entry.type, x: 160 + index * 120, y: 120 + (index % 3) * 90 }));
                    setAnnouncement(t("editor.palette.placed", { type: entry.type }));
                  }}
                  onPickConnector={() => {
                    setArcTool({ type: entry.type, source: null });
                    setAnnouncement(t("editor.palette.pick-source", { type: entry.type }));
                  }}
                />
              ))
            )}
            {arcTool !== null ? (
              <p className="editor__palette-tool">
                {arcTool.source === null ? t("editor.palette.pick-source", { type: arcTool.type }) : t("editor.palette.pick-target", { type: arcTool.type })}
              </p>
            ) : null}
          </aside>
          <svg
            className="editor__canvas"
            data-testid="editor-canvas"
            viewBox={`0 0 ${CANVAS_WIDTH} ${CANVAS_HEIGHT}`}
            width="100%"
            role="application"
            aria-label={t("editor.canvas.label")}
            onKeyDown={(event) => {
              // The keyboard path of the canvas (item 42): Escape
              // cancels the connector tool and the selection; with an
              // arc selected, Enter drops the inflection point at
              // the arc's measured midpoint - the same addWaypoint op
              // the pointer click commits.
              if (event.key === "Escape") {
                setArcTool(null);
                setSelectedArc(null);
                setAnnouncement(t("editor.keyboard-escape"));
                return;
              }
              if (event.key === "Enter" && selectedArc !== null) {
                const midpoint = arcMidpointOf({ state: canvas, arcId: selectedArc });
                if (midpoint !== null) {
                  setCanvas(addWaypoint({ state: canvas, arcId: selectedArc, x: midpoint.x, y: midpoint.y }));
                  setAnnouncement(t("editor.waypoint-mid"));
                }
              }
            }}
            onPointerUp={(event) => {
              const point = svgPoint(event);
              if (selectedArc !== null) {
                setCanvas(addWaypoint({ state: canvas, arcId: selectedArc, x: point.x, y: point.y }));
                setAnnouncement(t("editor.waypoint-added"));
                return;
              }
              setDrag(null);
            }}
          >
            <defs>
              <marker id="editor-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto">
                <path d="M 0 0 L 10 5 L 0 10 z" className="editor__arrow" />
              </marker>
            </defs>
            <rect x="0" y="0" width={CANVAS_WIDTH} height={CANVAS_HEIGHT} className="editor__canvas-bg" />
            {canvas.arcs.map((arc) => {
              const source = canvas.elements.find((element) => element.id === arc.source);
              const target = canvas.elements.find((element) => element.id === arc.target);
              if (source === undefined || target === undefined) {
                return null;
              }
              const points = [
                { x: source.x, y: source.y },
                ...arc.waypoints,
                { x: target.x, y: target.y },
              ];
              const polyline = points.map((point) => `${point.x},${point.y}`).join(" ");
              return (
                <g key={arc.id}>
                  <polyline
                    points={polyline}
                    className={selectedArc === arc.id ? "editor__arc editor__arc--selected" : "editor__arc"}
                    markerEnd="url(#editor-arrow)"
                  />
                  <line
                    x1={points[0]?.x}
                    y1={points[0]?.y}
                    x2={points[1]?.x}
                    y2={points[1]?.y}
                    className="editor__arc-hitbox"
                    tabIndex={0}
                    role="button"
                    aria-label={t("editor.arc-label", { id: arc.id })}
                    onPointerUp={(event) => {
                      event.stopPropagation();
                      setSelectedArc(arc.id);
                      setAnnouncement(t("editor.arc-selected", { id: arc.id }));
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        setSelectedArc(arc.id);
                        setAnnouncement(t("editor.arc-selected", { id: arc.id }));
                      }
                    }}
                  />
                </g>
              );
            })}
            {canvas.elements.map((element) => {
              const entry = palette.find((candidate) => candidate.type === element.type);
              const shape = entry?.shape ?? "ellipse";
              return (
                <g
                  key={element.id}
                  className="editor__element"
                  transform={`translate(${element.x}, ${element.y})`}
                  role="button"
                  tabIndex={0}
                  aria-label={element.type}
                  onPointerDown={(event) => {
                    event.stopPropagation();
                    if (arcTool !== null) {
                      pickElement(element.id);
                      return;
                    }
                    const point = svgPoint(event);
                    setDrag({ id: element.id, dx: point.x - element.x, dy: point.y - element.y });
                    setSelectedArc(null);
                  }}
                  onKeyDown={(event) => {
                    // The keyboard path (item 42): Enter or Space
                    // wires the armed connector, the arrow keys move
                    // the element - announced either way.
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      pickElement(element.id);
                      return;
                    }
                    nudgeElement(element, event);
                  }}
                  onPointerMove={(event) => {
                    if (drag?.id !== element.id) {
                      return;
                    }
                    const point = svgPoint(event);
                    setCanvas(moveElement({ state: canvas, id: element.id, x: point.x - drag.dx, y: point.y - drag.dy }));
                  }}
                  onPointerUp={(event) => {
                    event.stopPropagation();
                    setDrag(null);
                  }}
                >
                  {shape === "rectangle" ? (
                    <rect x={-26} y={-16} width={52} height={32} rx={4} className="editor__glyph" style={{ fill: entry?.fill ?? undefined, stroke: entry?.stroke ?? undefined }} />
                  ) : (
                    <ellipse rx={28} ry={20} className="editor__glyph" style={{ fill: entry?.fill ?? undefined, stroke: entry?.stroke ?? undefined }} />
                  )}
                  <text y={34} textAnchor="middle" className="editor__element-label">
                    {element.id}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      ) : null}
    </article>
  );
}

/** One palette entry button: the declared shape, not the name (original #218). */
function PaletteButton(props: { entry: PaletteEntry; onPickNode: () => void; onPickConnector: () => void }): ReactElement {
  const { t } = useAppTranslation();
  const isConnector = props.entry.ports !== null;
  return (
    <button
      type="button"
      className="editor__palette-item"
      onClick={isConnector ? props.onPickConnector : props.onPickNode}
      aria-label={props.entry.type}
    >
      <svg viewBox="0 0 44 28" aria-hidden="true" className="editor__palette-glyph">
        {props.entry.shape === "rectangle" ? (
          <rect x="10" y="8" width="24" height="12" rx="2" style={{ fill: props.entry.fill ?? undefined, stroke: props.entry.stroke ?? undefined }} />
        ) : props.entry.shape === "line" ? (
          <line x1="6" y1="14" x2="38" y2="14" className="editor__palette-line" />
        ) : (
          <ellipse cx="22" cy="14" rx="12" ry="8" style={{ fill: props.entry.fill ?? undefined, stroke: props.entry.stroke ?? undefined }} />
        )}
      </svg>
      <span className="editor__palette-type">{props.entry.type}</span>
      <span className="editor__palette-kind">{isConnector ? t("editor.palette.connector") : t("editor.palette.node")}</span>
    </button>
  );
}
