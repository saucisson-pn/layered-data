import { readdirSync, readFileSync, statSync } from "node:fs";
import { gzipSync } from "node:zlib";

// The bundle measurement (item 43, re-ruled by the owner on
// 2026-12-15): the bundle carries NO size limit - the rule is that
// ASSETS stay out of the bundle (the corpus .ld sources, the locales,
// images: emitted as static files via the ?url glob and
// assetsInlineLimit: 0 in vite.config.ts) while the PROGRAM ships inside
// it. This check measures the shipped JavaScript for honesty - raw
// per chunk plus gzip, the totals reported - and refuses a build whose
// route pages are not split into lazy chunks (a single-chunk build
// means the split moved nothing). The measurement runs AFTER
// `npm run build` (the Makefile's node-bundle target, wired into the
// check-node chain): the check reads the real dist output, it never
// estimates. The script is not a .test.ts on purpose: the test chain
// runs before the build, and a measurement without the build would be
// a skip, not a measurement.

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
}
