import { readdirSync, readFileSync, statSync } from "node:fs";
import { parseLanguage } from "../../src/domain/language/parser.ts";
import { compileLanguage } from "../../src/domain/language/compiler.ts";
import { makeSpace } from "../../src/domain/space.ts";
import type { Space } from "../../src/domain/space.ts";
import type { RawTree } from "../../src/domain/addresses.ts";
import assert from "node:assert/strict";

// The shared corpus space of the view harnesses (item 47): the whole
// corpus parsed and compiled through the REAL chain, assembled into
// the REAL space kernel - the view chain is measured against the
// corpus as it ships, never against fixtures. A corpus file that
// fails to parse is a loud failure here, exactly as the catalog's
// own rule (issue 23): the harness never runs on a thinner corpus.

/** Every .ld source of the corpus, in the catalog's own sorted order. */
function corpusFiles(): string[] {
  const files: string[] = [];
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory)) {
      const path = `${directory}/${entry}`;
      if (statSync(path).isDirectory()) {
        walk(path);
        continue;
      }
      if (path.endsWith(".ld")) {
        files.push(path);
      }
    }
  };
  walk("formalisms");
  files.sort();
  assert.ok(files.length > 0, "expected the corpus to carry .ld sources");
  return files;
}

/**
 * Assembles the corpus space once: parse, compile (both through the
 * real chain, a diagnostic a loud failure), then the space kernel.
 * Every view harness reads this same space - one corpus, one chain.
 */
export function corpusSpace(): Space {
  const trees: Record<string, RawTree> = {};
  for (const path of corpusFiles()) {
    const parsed = parseLanguage({ source: readFileSync(path, "utf8") });
    assert.deepEqual(parsed.diagnostics, [], `the corpus file ${path} must parse clean`);
    Object.assign(trees, compileLanguage({ layers: parsed.layers }).layers);
  }
  assert.ok(Object.keys(trees).length > 0, "expected the corpus to compile to layers");
  return makeSpace(trees);
}
