import type { ReactElement } from "react";
import { useAppTranslation } from "../i18n.ts";
import type { LoadedWorkshopLayer } from "../../services/workshopLayers.ts";

// Panel 1 of the workshop (item 39): the layers - the assembled
// space's layer list in the stable sorted order, the current one
// carried by aria-current, the measured counts of the two origins,
// and the visible failures (a failed source or an unparsable one is
// shown, never silently dropped - original #200's visible error
// state).

/** Props of the WorkshopLayersPanel component. */
export interface WorkshopLayersPanelProps {
  readonly layerNames: readonly string[];
  readonly currentLayer: string;
  readonly builtinCount: number;
  readonly sharedLayers: readonly LoadedWorkshopLayer[];
  readonly loadFailures: readonly Readonly<{ name: string; reason: string }>[];
  readonly parseFailures: readonly string[];
  readonly onPick: (name: string) => void;
}

/** Panel 1: the layers of the assembled space. */
export function WorkshopLayersPanel(props: WorkshopLayersPanelProps): ReactElement {
  const { t } = useAppTranslation();
  return (
    <section className="workshop-panel workshop-panel--layers" aria-labelledby="workshop-layers-heading">
      <h2 id="workshop-layers-heading">{t("workshop.layers.panel")}</h2>
      <p className="workshop-panel__note" data-testid="workshop-layers-counts">
        {t("workshop.layers.counts", { builtins: props.builtinCount, shared: props.sharedLayers.length })}
      </p>
      {props.loadFailures.length > 0 ? (
        <p className="workshop-panel__failures" data-testid="workshop-load-failures">
          {t("workshop.layers.failures")}{" "}
          {props.loadFailures.map((failure) => (
            <span key={failure.name} className="workshop-panel__failure">
              {failure.name} ({failure.reason})
            </span>
          ))}
        </p>
      ) : null}
      {props.parseFailures.length > 0 ? (
        <p className="workshop-panel__failures" data-testid="workshop-parse-failures">
          {t("workshop.layers.parse-failures")}{" "}
          {props.parseFailures.map((name) => (
            <span key={name} className="workshop-panel__failure">
              {name}
            </span>
          ))}
        </p>
      ) : null}
      <div className="workshop-layers" role="list">
        {props.layerNames.map((name) => (
          <button
            key={name}
            type="button"
            role="listitem"
            className="workshop-layers__item"
            aria-current={props.currentLayer === name ? "true" : undefined}
            onClick={() => props.onPick(name)}
          >
            {name}
          </button>
        ))}
      </div>
    </section>
  );
}
