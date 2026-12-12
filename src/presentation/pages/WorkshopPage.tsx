import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from "react";
import type { ReactElement } from "react";
import { logEvent } from "../../infrastructure/logging.ts";
import type { WorkshopCorpus } from "../../infrastructure/corpus.ts";
import type { AuthState } from "../../models/auth.ts";
import { LayerReference, PathReference } from "../../domain/addresses.ts";
import { asLayerName } from "../../domain/identifiers.ts";
import type { WorkshopAddress } from "../../models/workshopReads.ts";
import {
  assembleWorkshopSpace,
  closureOf,
  refinementChainOf,
  scanOf,
  visibleKeyRowsOf,
} from "../../models/workshopReads.ts";
import type { AssembledWorkshop, KeyScan } from "../../models/workshopReads.ts";
import { loadWorkshopLayers } from "../../services/workshopLayers.ts";
import type { LoadedWorkshopLayers, SharedLayersSource } from "../../services/workshopLayers.ts";
import { useAppTranslation } from "../i18n.ts";
import { LoadingState } from "../LoadingState.tsx";
import { WorkshopLayersPanel } from "../workshop/WorkshopLayersPanel.tsx";
import { FormalismPanel } from "../workshop/FormalismPanel.tsx";
import { FlatDataPanel } from "../workshop/FlatDataPanel.tsx";

// The two deep-reading panels are lazy chunks (original #200): they
// arrive with the first paint that needs them, never with the
// workshop's own chunk.
const MechanismPanel = lazy(() => import("../workshop/MechanismPanel.tsx").then((module) => ({ default: module.MechanismPanel })));
const CascadePanel = lazy(() => import("../workshop/CascadePanel.tsx").then((module) => ({ default: module.CascadePanel })));

// The workshop page (item 39, original #200, #216, #239): the
// authenticated work area. The visible shared formalisms load
// through the bounded port (a failed load is a visible error state,
// never an infinite spinner - original #200), the assembly merges
// them with the build-time corpus into ONE space, and the five
// panels read it: the layers, the formalism and the flattened data
// side by side (original #239), the mechanism and the resolution
// cascade below - the last two lazy-loaded, their chunks arrive on
// the first paint that needs them. The walk state (the current
// address, the history) lives here; the panels stay pure.

/** The load state of the shared layers. */
type LoadStatus = "loading" | "error" | "ready";

/** Props of the WorkshopPage container. */
export interface WorkshopPageProps {
  readonly auth: AuthState;
  readonly corpus: WorkshopCorpus;
  readonly layers: SharedLayersSource;
}

/** The workshop: the five panels over the assembled space. */
export function WorkshopPage(props: WorkshopPageProps): ReactElement {
  const { t } = useAppTranslation();
  const [status, setStatus] = useState<LoadStatus>("loading");
  const [loaded, setLoaded] = useState<LoadedWorkshopLayers | null>(null);
  const [walk, setWalk] = useState<readonly WorkshopAddress[]>([]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const refresh = useCallback(async (): Promise<void> => {
    setStatus("loading");
    try {
      const outcome = await loadWorkshopLayers({ source: props.layers });
      setLoaded(outcome);
      setStatus("ready");
      logEvent({ level: "DEBUG", event: "workshop.layers.loaded", fields: { layers: outcome.layers.length, failures: outcome.failures.length } });
    } catch (error) {
      setStatus("error");
      logEvent({ level: "ERROR", event: "workshop.layers.load-failed", fields: { cause: String(error) } });
    }
  }, [props.layers]);

  useEffect(() => {
    if (props.auth.kind === "authenticated") {
      void refresh();
    }
  }, [props.auth.kind, refresh]);

  const assembled: AssembledWorkshop = useMemo(
    () =>
      assembleWorkshopSpace({
        builtinTrees: props.corpus.trees,
        builtinSources: props.corpus.sources,
        userLayers: (loaded?.layers ?? []).map((layer) => ({ name: layer.name, source: layer.source })),
      }),
    [props.corpus, loaded],
  );

  const current: WorkshopAddress = useMemo(() => {
    const walked = walk[walk.length - 1];
    if (walked !== undefined) {
      return walked;
    }
    return { layer: assembled.layerNames[0] ?? "", path: [] };
  }, [walk, assembled.layerNames]);

  const rows = useMemo(() => visibleKeyRowsOf({ space: assembled.space, address: current }), [assembled.space, current]);
  const scan: KeyScan | null = useMemo(
    () => (selectedKey === null ? null : scanOf({ space: assembled.space, address: current, key: selectedKey })),
    [assembled.space, current, selectedKey],
  );
  const closure = useMemo(() => closureOf({ space: assembled.space, address: current }), [assembled.space, current]);
  const chain = useMemo(() => refinementChainOf({ space: assembled.space, address: current }), [assembled.space, current]);
  const declaredRefines = useMemo(() => {
    const entries = assembled.space.refinesAt({ layer: asLayerName(current.layer), path: [] });
    const labels: string[] = [];
    for (const entry of entries) {
      if (entry instanceof LayerReference) {
        labels.push(`@${entry.layer}`);
      } else if (entry instanceof PathReference) {
        labels.push(`@${entry.anchor}/${entry.path.join("/")}`);
      }
    }
    return labels;
  }, [assembled.space, current.layer]);

  if (props.auth.kind !== "authenticated") {
    return (
      <article data-testid="workshop-page" className="workshop workshop--locked">
        <h1>{t("workshop.title")}</h1>
        <p>{t("workshop.sign-in-required")}</p>
      </article>
    );
  }
  return (
    <article data-testid="workshop-page" className="workshop">
      <h1>{t("workshop.title")}</h1>
      {status === "loading" ? (
        <LoadingState />
      ) : status === "error" ? (
        <p className="workshop__error" data-testid="workshop-error">
          {t("workshop.error")}{" "}
          <button type="button" onClick={() => void refresh()}>
            {t("workshop.retry")}
          </button>
        </p>
      ) : (
        <div className="workshop__layout">
          <WorkshopLayersPanel
            layerNames={assembled.layerNames}
            currentLayer={current.layer}
            builtinCount={Object.keys(props.corpus.trees).length}
            sharedLayers={loaded?.layers ?? []}
            loadFailures={loaded?.failures ?? []}
            parseFailures={assembled.parseFailures}
            onPick={(name) => {
              setSelectedKey(null);
              setWalk([...walk, { layer: name, path: [] }]);
            }}
          />
          <div className="workshop__reading">
            <div className="workshop__side-by-side">
              <FormalismPanel
                address={current}
                declaredRefines={declaredRefines}
                source={assembled.sources[current.layer] ?? ""}
                onGoto={(target) => {
                  // A source line's click unfolds its entry in the
                  // flattened formalism beside it (original #224):
                  // the walk opens the address, the flat panel
                  // re-renders at it.
                  setSelectedKey(null);
                  setWalk([...walk, { layer: target.layer, path: [...target.path] }]);
                }}
              />
              <FlatDataPanel
                address={current}
                rows={rows}
                selectedKey={selectedKey}
                historyLength={walk.length}
                onBack={() => {
                  setSelectedKey(null);
                  setWalk(walk.slice(0, -1));
                }}
                onReset={() => {
                  setSelectedKey(null);
                  setWalk([...walk, { layer: current.layer, path: [] }]);
                }}
                onSegment={(index) => {
                  setSelectedKey(null);
                  setWalk([...walk, { layer: current.layer, path: current.path.slice(0, index + 1) }]);
                }}
                onOpen={(target) => {
                  setSelectedKey(null);
                  setWalk([...walk, target]);
                }}
                onSelectKey={setSelectedKey}
              />
            </div>
            <div className="workshop__side-by-side workshop__side-by-side--below">
              <Suspense fallback={<LoadingState />}>
                <MechanismPanel scan={scan} selectedKey={selectedKey} closure={closure} />
              </Suspense>
              <Suspense fallback={<LoadingState />}>
                <CascadePanel history={walk.length > 0 ? walk : [current]} chain={chain} />
              </Suspense>
            </div>
          </div>
        </div>
      )}
    </article>
  );
}
