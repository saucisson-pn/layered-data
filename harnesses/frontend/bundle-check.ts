import { readdirSync, readFileSync, statSync } from "node:fs";
import { gzipSync } from "node:zlib";

// The bundle budget check (item 43): the shipped JavaScript measured
// against the plan's budget - 400 KB of raw script across the built
// chunks, gzip reported beside it for honesty. The measurement runs
// AFTER `npm run build` (the Makefile's node-bundle target, wired into
// the check-node chain): the check reads the real dist output, it
// never estimates. Code splitting (the lazy route pages) keeps the
// entry small and pays each page's cost on visit; the budget covers
// the SUM, so a split that merely moved weight around cannot pass a
// fat total. The script is not a .test.ts on purpose: the test chain
// runs before the build, and a budget check without the build would
// be a skip, not a measurement.

/** The plan's budget: 400 KB of raw shipped JavaScript. */
const BUNDLE_BUDGET_BYTES = 400 * 1024;

/** The build output directory of vite.config.ts (root "src", outDir "../dist"). */
const DIST_DIRECTORY = "dist";

/** One measured chunk of the built output. */
interface MeasuredChunk {
  readonly name: string;
  readonly bytes: number;
  readonly gzipBytes: number;
}

/** Collects every JavaScript chunk of the build output, recursively. */
function measureChunks(): MeasuredChunk[] {
  const chunks: MeasuredChunk[] = [];
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory)) {
      const path = `${directory}/${entry}`;
      if (statSync(path).isDirectory()) {
        walk(path);
        continue;
      }
      if (path.endsWith(".js")) {
        const content = readFileSync(path);
        chunks.push({ name: path, bytes: content.length, gzipBytes: gzipSync(content).length });
      }
    }
  };
  walk(DIST_DIRECTORY);
  return chunks;
}

const chunks = measureChunks();
if (chunks.length === 0) {
  console.error(`bundle-check: no JavaScript chunks under ${DIST_DIRECTORY} - run "npm run build" first`);
  process.exitCode = 1;
} else {
  const totalBytes = chunks.reduce((sum, chunk) => sum + chunk.bytes, 0);
  const totalGzipBytes = chunks.reduce((sum, chunk) => sum + chunk.gzipBytes, 0);
  chunks.sort((left, right) => right.bytes - left.bytes);
  for (const chunk of chunks) {
    console.log(`  ${String(chunk.bytes).padStart(7)} B  (${String(chunk.gzipBytes).padStart(7)} B gzip)  ${chunk.name}`);
  }
  console.log(`  total: ${totalBytes} B (${totalGzipBytes} B gzip) across ${chunks.length} chunks`);
  // Code splitting is pinned by its own artifact: the entry alone
  // cannot be the whole build once the route pages are lazy chunks.
  if (chunks.length < 2) {
    console.error("bundle-check: a single chunk - the route pages are not split (item 43's lazy imports)");
    process.exitCode = 1;
  }
  if (totalBytes > BUNDLE_BUDGET_BYTES) {
    console.error(`bundle-check: ${totalBytes} B of shipped JavaScript exceeds the ${BUNDLE_BUDGET_BYTES} B budget`);
    process.exitCode = 1;
  }
}
