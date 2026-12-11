import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { compileLanguage } from "../../src/domain/language/compiler.ts";
import { parseLanguage } from "../../src/domain/language/parser.ts";
import { isLayerName, layerName } from "../models/layers.ts";
import type { LayerName } from "../models/layers.ts";
import { logEvent } from "./logger.ts";

// The built-in layer catalog (issue 23): the read-only layer source of
// the server, snapshotted from the corpus directory at boot. The layer
// API is read-only at birth - the write path is born in issue 29 - so
// the catalog needs no store: it walks the corpus once, in sorted file
// order, exactly like the specification harness assembles a space. A
// name written by several files is served from the LATER file, the
// same last-wins rule the assembled space follows; the served source
// is the whole containing file, the unit of writing (a citation can
// cross files, so a layer alone is not). A corpus file that fails to
// parse is a loud boot failure, not a silently thinner listing: the
// CI chain already refuses a corpus with diagnostics.

/** One served built-in layer: its name and the source text that writes it. */
export interface CorpusLayer {
  readonly name: LayerName;
  readonly builtIn: true;
  readonly source: string;
}

/** The boot-time snapshot of the built-in corpus. */
export interface CorpusCatalog {
  /** Every served layer, sorted by name. */
  listLayers(): readonly CorpusLayer[];
  /** The layer with the given name, undefined when the corpus does not serve it. */
  layerByName(name: LayerName): CorpusLayer | undefined;
}

/** Fields of createCorpusCatalog. */
export interface CreateCorpusCatalogOptions {
  readonly corpusRoot: string;
}

/** Lists the .ld files of a corpus directory, recursively, sorted. */
function corpusLayerFiles(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...corpusLayerFiles(full));
    else if (entry.name.endsWith(".ld")) files.push(full);
  }
  return files.sort();
}

/**
 * Builds the boot-time catalog: parses and compiles every corpus file
 * (a diagnostic is a loud boot failure) and indexes name to source
 * with the later file winning on a duplicate name.
 */
export function createCorpusCatalog(options: CreateCorpusCatalogOptions): CorpusCatalog {
  const { corpusRoot } = options;
  logEvent({ level: "DEBUG", event: "corpus.catalog.build", fields: { corpusRoot } });
  const byName = new Map<LayerName, CorpusLayer>();
  for (const file of corpusLayerFiles(corpusRoot)) {
    const source = readFileSync(file, "utf8");
    const parsed = parseLanguage({ source });
    if (parsed.diagnostics.length > 0) {
      throw new Error(`corpus diagnostics in ${file}: ${JSON.stringify(parsed.diagnostics)}`);
    }
    const compiled = compileLanguage({ layers: parsed.layers });
    for (const rawName of Object.keys(compiled.layers)) {
      if (!isLayerName(rawName)) {
        throw new Error(`corpus layer name is not writable by the grammar: ${rawName}`);
      }
      const name = layerName(rawName);
      byName.set(name, { name, builtIn: true, source });
    }
  }
  logEvent({ level: "DEBUG", event: "corpus.catalog.built", fields: { layers: byName.size } });
  const sorted = [...byName.values()].sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
  return {
    listLayers() {
      return sorted;
    },
    layerByName(name: LayerName) {
      return byName.get(name);
    },
  };
}
