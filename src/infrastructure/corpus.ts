import { parseLanguage } from "../domain/language/parser.ts";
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

/** The bundled corpus sources, keyed by their module path, loaded at build time. */
const SOURCES = import.meta.glob("../../formalisms/**/*.ld", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

/** One corpus source: its sorted module path and its text. */
export interface CorpusSource {
  readonly path: string;
  readonly source: string;
}

/**
 * The corpus sources in the catalog's own order: sorted by path, the
 * later file winning on a duplicate layer name - the same snapshot
 * the server's catalog serves at boot.
 */
export function loadCorpusSources(): readonly CorpusSource[] {
  const ordered: CorpusSource[] = [];
  for (const [path, source] of Object.entries(SOURCES)) {
    if (typeof source === "string" && path.endsWith(".ld")) {
      ordered.push({ path, source });
    }
  }
  ordered.sort((first, second) => (first.path < second.path ? -1 : first.path > second.path ? 1 : 0));
  return ordered;
}

/** The compiled corpus: the served layer trees and the sources they came from. */
export interface WorkshopCorpus {
  /** The served layer name to raw tree map, the later file winning on a duplicate name. */
  readonly trees: Readonly<Record<string, RawTree>>;
  /** The served layer name to its whole containing file's source (the unit of writing, issue 23). */
  readonly sources: Readonly<Record<string, string>>;
  /** The measured inventory every public page reads (item 38). */
  readonly inventory: WorkshopInventory;
}

/**
 * Assembles the workshop corpus once: parse every corpus file in the
 * catalog's order (a diagnostic is a loud failure - the CI chain
 * already refuses a corpus with diagnostics), then compile ALL the
 * parsed layers in ONE pass - the citation expansion crosses files
 * (the dinner cites the template of another file), so a per-file
 * compile would silently lose the generated members; the compiled
 * whole is the corpus as it ships. Called exactly once by the shell;
 * the corpus is build-time data, never fetched.
 */
export function assembleWorkshopCorpus(): WorkshopCorpus {
  const trees: Record<string, RawTree> = {};
  const sources: Record<string, string> = {};
  const layers: ReturnType<typeof parseLanguage>["layers"] = [];
  for (const { source } of loadCorpusSources()) {
    const parsed = parseLanguage({ source });
    if (parsed.diagnostics.length > 0) {
      // The catalog's own honesty (issue 23): a corpus file that
      // fails to parse is a loud failure, never a thinner listing.
      throw new Error(`corpus source does not parse: ${parsed.diagnostics[0]?.code}`);
    }
    layers.push(...parsed.layers);
    for (const layer of parsed.layers) {
      sources[layer.name] = source;
    }
  }
  const compiled = compileLanguage({ layers });
  for (const [name, tree] of Object.entries(compiled.layers)) {
    trees[name] = tree;
  }
  return { trees, sources, inventory: buildWorkshopInventory({ trees }) };
}
