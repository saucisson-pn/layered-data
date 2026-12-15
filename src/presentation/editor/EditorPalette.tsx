import type { ReactElement } from "react";
import type { PaletteEntry } from "../../models/modelCanvas.ts";
import { useAppTranslation } from "../i18n.ts";
import type { ArcTool } from "./EditorCanvas.tsx";

// The editor's palette (item 41, original #218): exactly the chosen
// display formalism's declared glyphs - the declared shapes and
// ports, never names - each as a button that places a node or
// starts the two-click arc tool.

/** The palette glyph preview's viewBox and the glyph boxes inside it. */
const PALETTE_GLYPH_VIEW_BOX = "0 0 44 28";
const PALETTE_RECTANGLE_GLYPH = { x: 10, y: 8, width: 24, height: 12, rx: 2 } as const;
const PALETTE_LINE_GLYPH = { x1: 6, y1: 14, x2: 38, y2: 14 } as const;
const PALETTE_ELLIPSE_GLYPH = { cx: 22, cy: 14, rx: 12, ry: 8 } as const;

/** The palette panel: exactly the declared glyphs, plus the arc tool's picking hint. */
export function PalettePanel(props: {
  readonly palette: readonly PaletteEntry[];
  readonly arcTool: ArcTool | null;
  readonly onPickNode: (type: string) => void;
  readonly onPickConnector: (type: string) => void;
}): ReactElement {
  const { t } = useAppTranslation();
  return (
    <aside className="editor__palette" aria-label={t("editor.palette.title")}>
      <h2>{t("editor.palette.title")}</h2>
      {props.palette.length === 0 ? (
        <p className="editor__palette-empty">{t("editor.palette.empty")}</p>
      ) : (
        props.palette.map((entry) => (
          <PaletteButton
            key={entry.type}
            entry={entry}
            onPickNode={() => props.onPickNode(entry.type)}
            onPickConnector={() => props.onPickConnector(entry.type)}
          />
        ))
      )}
      {props.arcTool !== null ? (
        <p className="editor__palette-tool">
          {props.arcTool.source === null
            ? t("editor.palette.pick-source", { type: props.arcTool.type })
            : t("editor.palette.pick-target", { type: props.arcTool.type })}
        </p>
      ) : null}
    </aside>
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
      <svg viewBox={PALETTE_GLYPH_VIEW_BOX} aria-hidden="true" className="editor__palette-glyph">
        {props.entry.shape === "rectangle" ? (
          <rect {...PALETTE_RECTANGLE_GLYPH} style={{ fill: props.entry.fill ?? undefined, stroke: props.entry.stroke ?? undefined }} />
        ) : props.entry.shape === "line" ? (
          <line {...PALETTE_LINE_GLYPH} className="editor__palette-line" />
        ) : (
          <ellipse {...PALETTE_ELLIPSE_GLYPH} style={{ fill: props.entry.fill ?? undefined, stroke: props.entry.stroke ?? undefined }} />
        )}
      </svg>
      <span className="editor__palette-type">{props.entry.type}</span>
      <span className="editor__palette-kind">{isConnector ? t("editor.palette.connector") : t("editor.palette.node")}</span>
    </button>
  );
}
