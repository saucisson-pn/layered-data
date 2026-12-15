import { isUserFormalismName, type FormalismName } from "../../domain/formalismNames.ts";
import { asSourceText, type SourceText } from "../../domain/language/parser.ts";
import type { BaseUrl } from "../../models/url.ts";
import { WorkshopLayersError } from "../../services/workshopLayers.ts";
import type { SharedLayerStatus, SharedLayerView, SharedLayerVisibility, SharedLayersSource } from "../../services/workshopLayers.ts";

// The fetch-based shared layers client (item 39, original #200): the
// /api/shared-layers listing and the /api/layers/@owner/:name read,
// every wait bounded by an AbortController timeout - no call hangs
// forever, every failure throws the typed error the page shows as
// its visible error state.

/** Path of the shared listing, shared with the server route table. */
export const SHARED_LAYERS_ENDPOINT_PATH = "/api/shared-layers";

/** The prefix of the cross-user formalism read, shared with the server route table. */
const LAYERS_ENDPOINT_PREFIX = "/api/layers/";

/** The bound of one API wait, in milliseconds (original #200: bounded waits). */
const FETCH_TIMEOUT_MS = 8000;

/** The listing page the workshop reads: its size (the first page contract, issue 31). */
const LISTING_PAGE_LIMIT = 100;

/** The listing page the workshop reads: its offset (always the first page). */
const LISTING_PAGE_OFFSET = 0;

/** One bounded JSON fetch: the timeout aborts, the typed error carries the reason. */
async function boundedFetchJson(options: { readonly url: string }): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(options.url, {
      headers: { accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new WorkshopLayersError(`layers request to ${options.url} failed with status ${response.status}`);
    }
    return (await response.json()) as unknown;
  } catch (error) {
    if (error instanceof WorkshopLayersError) {
      throw error;
    }
    throw new WorkshopLayersError(`layers request to ${options.url} failed: ${String(error instanceof Error ? error.message : error)}`, { cause: error });
  } finally {
    clearTimeout(timer);
  }
}

/** The shared layer wire shape of the listing (issue 31, ADR-0107 draft). */
interface SharedLayerWire {
  readonly name: unknown;
  readonly status: unknown;
  readonly visibility: unknown;
}

/** Narrows one listing entry to the wire's closed sets; a malformed entry is a typed error, never a silent skip. */
function sharedLayerViewOf(entry: unknown): SharedLayerView | null {
  if (typeof entry !== "object" || entry === null) {
    return null;
  }
  const wire = entry as SharedLayerWire;
  if (!isUserFormalismName(wire.name)) {
    return null;
  }
  if (wire.status !== "draft" && wire.status !== "frozen") {
    return null;
  }
  if (wire.visibility !== "private" && wire.visibility !== "public") {
    return null;
  }
  const status: SharedLayerStatus = wire.status;
  const visibility: SharedLayerVisibility = wire.visibility;
  return { name: wire.name, status, visibility };
}

/** The payload of one shared formalism read: its source. */
interface LayerSourceWire {
  readonly source: unknown;
}

/**
 * Builds the fetch-based SharedLayersSource against a validated base
 * URL. The listing serves the first page in the store's stable order;
 * the source read carries the @owner segment inside the formalism's
 * own full name, so no namespace is derived client-side.
 */
export function createSharedLayersClient(options: { readonly baseUrl: BaseUrl }): SharedLayersSource {
  const { baseUrl } = options;
  return {
    async listVisible(): Promise<readonly SharedLayerView[]> {
      const url = `${baseUrl}${SHARED_LAYERS_ENDPOINT_PATH}?limit=${LISTING_PAGE_LIMIT}&offset=${LISTING_PAGE_OFFSET}`;
      const payload = (await boundedFetchJson({ url })) as { layers?: unknown };
      const layers = payload?.layers;
      if (!Array.isArray(layers)) {
        throw new WorkshopLayersError(`shared layers listing at ${url} does not match the domain type`);
      }
      const views: SharedLayerView[] = [];
      for (const entry of layers) {
        const view = sharedLayerViewOf(entry);
        if (view === null) {
          throw new WorkshopLayersError(`shared layers listing at ${url} carries a malformed entry: ${JSON.stringify(entry)}`);
        }
        views.push(view);
      }
      return views;
    },
    async fetchSource(name: FormalismName): Promise<SourceText> {
      const encoded = name.split("/").map(encodeURIComponent).join("/");
      const url = `${baseUrl}${LAYERS_ENDPOINT_PREFIX}${encoded}`;
      const payload = (await boundedFetchJson({ url })) as LayerSourceWire;
      if (typeof payload?.source !== "string") {
        throw new WorkshopLayersError(`layer source at ${url} does not match the domain type`);
      }
      return asSourceText(payload.source);
    },
  };
}
