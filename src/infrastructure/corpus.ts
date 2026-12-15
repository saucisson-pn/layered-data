import { asLayerName } from "../domain/identifiers.ts";
import type { LayerName } from "../domain/identifiers.ts";
import { parseLanguage } from "../domain/language/parser.ts";
import type { LanguageLayer } from "../domain/language/parser.ts";
import { compileLanguage } from "../domain/language/compiler.ts";
import { buildWorkshopInventory } from "../models/workshopInventory.ts";
import type { WorkshopInventory } from "../models/workshopInventory.ts";
import type { RawTree } from "../domain/addresses.ts";

// The build-time corpus of the public pages (item 38, mirroring the
// original's decision): the Discover pages emit no authenticated
// request - the /api routes sit behind the credential middleware and
// the public zone reads the corpus that ships with the application,
// bundled at build time exactly the way the server's catalog
// snapshots it at boot. The loader mirrors the catalog's own rules
// (issue 23): every .ld file under formalisms/, in sorted path
// order, a name written by several files served from the LATER file,
// and a source that does not parse is a loud failure - never a
// silently thinner corpus. The inventory (item 38's measured shape)
// is built once and shared by every page; every count the pages
// display comes from it.

/** The bundled corpus sources, keyed by their module path, emitted as static assets. */
// The "?url" glob emits each .ld file as a static asset and hands the bundle
// only its URL: the sources ship as data files, not as JavaScript string
// literals, so the corpus stays out of the measured bundle budget (item 43).
const SOURCE_URLS = import.meta.glob("../../formalisms/**/*.ld", { query: "?url", import: "default", eager: true }) as Record<string, string>;

/** The layer file extension of the corpus sources. */
const LAYER_FILE_EXTENSION = ".ld";

/** Typed error of the corpus loader; the cause chain is preserved. */
export class CorpusLoadError extends Error {
  /** @param message log message; @param options optional Error cause */
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "CorpusLoadError";
  }
}

/** One corpus source: its sorted module path and its text. */
export interface CorpusSource {
  readonly path: string;
  readonly source: string;
}

/**
 * The corpus sources in the catalog's own order: sorted by path, the
 * later file winning on a duplicate layer name - the same snapshot
 * the server's catalog serves at boot. A failed fetch is a
 * CorpusLoadError with the cause preserved - never a silently
 * thinner corpus.
 */
export async function loadCorpusSources(): Promise<readonly CorpusSource[]> {
  const ordered: CorpusSource[] = [];
  for (const [path, url] of Object.entries(SOURCE_URLS)) {
    if (typeof url === "string" && path.endsWith(LAYER_FILE_EXTENSION)) {
      let response: Response;
      try {
        response = await fetch(url);
      } catch (cause) {
        throw new CorpusLoadError(`corpus source fetch failed: ${path}`, { cause });
      }
      if (!response.ok) {
        throw new CorpusLoadError(`corpus source answered HTTP ${response.status}: ${path}`);
      }
      let source: string;
      try {
        source = await response.text();
      } catch (cause) {
        throw new CorpusLoadError(`corpus source body unreadable: ${path}`, { cause });
      }
      ordered.push({ path, source });
    }
  }
  ordered.sort((first, second) => (first.path < second.path ? -1 : first.path > second.path ? 1 : 0));
  return ordered;
}

/** The compiled corpus: the served layer trees and the sources they came from. */
export interface WorkshopCorpus {
  /** The served layer name to raw tree map, the later file winning on a duplicate name. */
  readonly trees: Readonly<Record<LayerName, RawTree>>;
  /** The served layer name to its whole containing file's source (the unit of writing, issue 23). */
  readonly sources: Readonly<Record<LayerName, string>>;
  /** The measured inventory every public page reads (item 38). */
  readonly inventory: WorkshopInventory;
}

/**
 * Assembles the workshop corpus once: fetch every corpus source (they
 * ship as static assets, not as inlined JavaScript - item 43's rule),
 * parse each in the catalog's order (a diagnostic is a loud failure -
 * the CI chain already refuses a corpus with diagnostics), compile ALL
 * the parsed layers in ONE pass - the citation expansion crosses files
 * (the dinner cites the template of another file), so a per-file
 * compile would silently lose the generated members - then build
 * the measured inventory. Called exactly once by the shell after
 * mount; a load failure is a typed CorpusLoadError, never swallowed.
 */
export async function assembleWorkshopCorpus(): Promise<WorkshopCorpus> {
  const trees: Record<LayerName, RawTree> = {};
  const sources: Record<LayerName, string> = {};
  const layers: LanguageLayer[] = [];
  for (const { path, source } of await loadCorpusSources()) {
    const parsed = parseLanguage({ source });
    if (parsed.diagnostics.length > 0) {
      // The catalog's own honesty (issue 23): a corpus file that
      // fails to parse is a loud failure, never a thinner listing.
      throw new Error(`corpus source does not parse: ${path} (${parsed.diagnostics[0]?.code})`);
    }
    layers.push(...parsed.layers);
    for (const layer of parsed.layers) {
      // The later file wins on a duplicate layer name (issue 23).
      sources[asLayerName(layer.name)] = source;
    }
  }
  const compiled = compileLanguage({ layers });
  for (const [name, tree] of Object.entries(compiled.layers)) {
    // The compiler's keys are the layer names the parser branded at its boundary.
    trees[asLayerName(name)] = tree;
  }
  return { trees, sources, inventory: buildWorkshopInventory({ trees }) };
}
