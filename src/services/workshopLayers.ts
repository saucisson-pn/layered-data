import type { FormalismName } from "../domain/formalismNames.ts";
import type { SourceText } from "../domain/language/parser.ts";

// The shared layers port of the workshop (item 39, original #200):
// where the visible shared formalisms and their sources come from.
// The I/O lives in infrastructure behind this interface; the source
// bounds every wait (a bounded API wait with a visible error state -
// no infinite spinner) and the loader answers with the loaded layers
// and the failures kept visible, never silently dropped.

/** The statuses a shared formalism can carry on the wire (ADR-0106; the server's closed set). */
export type SharedLayerStatus = "draft" | "frozen";

/** The visibilities a shared formalism can carry on the wire (ADR-0107 draft; the server's closed set). */
export type SharedLayerVisibility = "private" | "public";

/** One visible shared formalism of the listing: its name, status and visibility (the wire's own shape). */
export interface SharedLayerView {
  readonly name: FormalismName;
  readonly status: SharedLayerStatus;
  readonly visibility: SharedLayerVisibility;
}

/** One loaded workshop layer: the listing's facts plus the whole source. */
export interface LoadedWorkshopLayer {
  readonly name: FormalismName;
  readonly status: SharedLayerStatus;
  readonly visibility: SharedLayerVisibility;
  readonly source: SourceText;
}

/** The outcome of one bounded load: the layers that answered, and the ones that failed with a reason. */
export interface LoadedWorkshopLayers {
  readonly layers: readonly LoadedWorkshopLayer[];
  readonly failures: readonly Readonly<{ name: FormalismName; reason: string }>[];
}

/** Transport-agnostic source of the shared formalisms. */
export interface SharedLayersSource {
  /** The visible shared formalisms' first page, in the listing's stable order. */
  listVisible(): Promise<readonly SharedLayerView[]>;
  /** The whole source of one shared formalism (@owner/name). */
  fetchSource(name: FormalismName): Promise<SourceText>;
}

/** Typed error of the shared layers port; the cause chain is preserved. */
export class WorkshopLayersError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "WorkshopLayersError";
  }
}

/** Fields of loadWorkshopLayers. */
export interface LoadWorkshopLayersOptions {
  readonly source: SharedLayersSource;
}

/**
 * Loads the workshop's shared layers: the listing first, then every
 * layer's source in parallel, the source bounding every wait. A failed
 * listing fails the whole load (nothing to show); a failed source
 * keeps the layer in the failures with its reason - the panel shows
 * both, an error state is always visible, never an infinite spinner.
 */
export async function loadWorkshopLayers(options: LoadWorkshopLayersOptions): Promise<LoadedWorkshopLayers> {
  const listed = await options.source.listVisible();
  const settled = await Promise.allSettled(
    listed.map(async (layer): Promise<LoadedWorkshopLayer> => ({
      name: layer.name,
      status: layer.status,
      visibility: layer.visibility,
      source: await options.source.fetchSource(layer.name),
    })),
  );
  const layers: LoadedWorkshopLayer[] = [];
  const failures: Array<{ name: FormalismName; reason: string }> = [];
  for (let index = 0; index < settled.length; index += 1) {
    const outcome = settled[index];
    const layer = listed[index];
    if (layer === undefined || outcome === undefined) {
      continue;
    }
    if (outcome.status === "fulfilled") {
      layers.push(outcome.value);
    } else {
      failures.push({ name: layer.name, reason: String(outcome.reason instanceof Error ? outcome.reason.message : outcome.reason) });
    }
  }
  return { layers, failures };
}
