import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCorpusCatalog } from "../../server/infrastructure/corpus.ts";
import type { CorpusCatalog } from "../../server/infrastructure/corpus.ts";

// A throwaway corpus for the harnesses that build a route table (issue
// 23): the layer API needs a catalog, and a two-layer fixture keeps
// those tests independent of the real corpus contents.

/** The source of the alpha fixture, pinned so wire tests can pin the served payload. */
export const ALPHA_SOURCE = ["layer alpha", "  specification", "    alpha", "      abstract answer", ""].join("\n");

/** A built catalog over a temp corpus: alpha under kernel/, beta at the root. */
export function testCorpus(): { readonly catalog: CorpusCatalog; readonly cleanup: () => void } {
  const root = mkdtempSync(join(tmpdir(), "corpus-root-"));
  mkdirSync(join(root, "kernel"));
  writeFileSync(join(root, "kernel", "alpha.ld"), ALPHA_SOURCE);
  writeFileSync(join(root, "beta.ld"), "layer beta\n");
  return {
    catalog: createCorpusCatalog({ corpusRoot: root }),
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}
