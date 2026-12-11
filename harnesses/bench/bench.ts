// The kernel benchmark harness (rebuild plan item 17).
//
// Runs under bare Node with native type stripping and an exposed
// garbage collector - the flag is the point: every sample starts
// from a forced collection, so the medians measure the kernel, not
// the collector's mood:
//
//   node --expose-gc harnesses/bench/bench.ts [corpus-directory]
//
// The corpus directory defaults to formalisms (the corpus of item
// 10); when absent the benchmark refuses to run, loudly - a
// benchmark without its workload is not a green pass. The harness
// is a measurement, not a threshold: it fails when an operation
// cannot run (or the collector is not exposed), never because a
// runner is slow. Every displayed number is measured at run time -
// the counts, the medians and the heap growth - nothing is
// hardcoded, and no number here is ever an expectation to defend:
// regressions are read by comparing runs, not by this program.

import * as fs from "node:fs";
import * as path from "node:path";

import { asLayerName, asLayerPath } from "../../src/domain/identifiers.ts";
import { isDictionary, type Address, type RawTree, type RawValue } from "../../src/domain/addresses.ts";
import { parseLanguage } from "../../src/domain/language/parser.ts";
import { compileLanguage } from "../../src/domain/language/compiler.ts";
import { expandCitations } from "../../src/domain/language/citations.ts";
import { makeSpace, type Space } from "../../src/domain/space.ts";
import { desugarSpace } from "../../src/domain/desugaring.ts";

// The exposed collector: present only under --expose-gc, and the
// harness refuses to measure without it (a silent fallback would
// report collector noise as kernel time).
const gc = (globalThis as { gc?: () => void }).gc;

// One forced collection settles, one more settles again: the double
// call is measured practice for a stable heap floor.
const settle = (): void => {
  if (gc !== undefined) {
    gc();
    gc();
  }
};

const heapUsed = (): number => process.memoryUsage().heapUsed;

/** Every .ld file under the corpus directory, recursively. */
const corpusLayerFiles = (directory: string): string[] => {
  const files: string[] = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...corpusLayerFiles(full));
    else if (entry.name.endsWith(".ld")) files.push(full);
  }
  return files.sort();
};

/** Compile the corpus the way the corpus pass does: parse and compile
 * every file, collect the declarations across files, expand the
 * citations once over the whole corpus (a citation may cross file
 * boundaries - the layer index is one corpus, not 122 islands). */
const compileCorpus = (files: readonly string[]): Record<string, RawTree> => {
  const trees: Record<string, RawTree> = {};
  let declarations: ReturnType<typeof compileLanguage>["declarations"] = [];
  for (const file of files) {
    const source = fs.readFileSync(file, "utf8");
    const parsed = parseLanguage({ source });
    if (parsed.diagnostics.length > 0) {
      throw new Error("corpus diagnostics in " + file + ": " + JSON.stringify(parsed.diagnostics));
    }
    const compiled = compileLanguage({ layers: parsed.layers });
    for (const name of Object.keys(compiled.layers)) {
      // compileLanguage returns RawTree values keyed by layer name; the cast
      // narrows the indexed access to the declared tree type.
      trees[name] = compiled.layers[name] as RawTree;
    }
    declarations = declarations.concat(compiled.declarations);
  }
  return expandCitations({ layerTrees: trees, declarations });
};

/** Every address of a tree set: the layer roots and every
 * dictionary node under them, the same walk the corpus pass
 * measures with. */
const addressesOf = (trees: Record<string, RawTree>): Address[] => {
  const addresses: Address[] = [];
  for (const name of Object.keys(trees)) {
    const root: RawTree | undefined = trees[name];
    if (root === undefined) continue;
    const walk = (node: RawTree, segments: string[]): void => {
      addresses.push([asLayerName(name), asLayerPath(segments)]);
      for (const key of Object.keys(node)) {
        const child: RawValue | undefined = node[key];
        if (isDictionary(child)) walk(child, [...segments, key]);
      }
    };
    walk(root, []);
  }
  return addresses;
};

/** The read workload of one address: every member key read the way
 * the corpus pass reads them. */
const readsOf = (space: Space, addresses: readonly Address[]): number => {
  let reads = 0;
  for (const [layer, segments] of addresses) {
    for (const key of space.keys({ layer, path: segments })) {
      space.read({ layer, path: segments, key });
      reads += 1;
    }
  }
  return reads;
};

/** One measured operation: a name, a workload returning its own
 * measured count, and the noun the count names. */
interface BenchOperation {
  readonly name: string;
  readonly noun: string;
  readonly run: () => number;
}

/** The sample count of every operation - small on purpose: the
 * medians are for reading runs against each other, not for
 * publishing absolute numbers. */
const SAMPLES = 7;

interface Sampled {
  readonly count: number;
  readonly medianMs: number;
  readonly medianHeapKiB: number;
}

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = sorted[Math.floor(sorted.length / 2)] ?? 0;
  return middle;
};

const measure = (operation: BenchOperation): Sampled => {
  if (gc === undefined) {
    throw new Error("the collector is not exposed: run with --expose-gc");
  }
  // One warmup call outside the samples: the first execution pays
  // the parser's and the compiler's lazy compilation, the samples
  // measure the settled kernel.
  const warmupCount = operation.run();
  const times: number[] = [];
  const heaps: number[] = [];
  for (let index = 0; index < SAMPLES; index++) {
    settle();
    const heapBefore = heapUsed();
    const started = process.hrtime.bigint();
    const count = operation.run();
    const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
    const heapKiB = (heapUsed() - heapBefore) / 1024;
    if (index === 0 && count !== warmupCount) {
      throw new Error("the workload is not deterministic: " + operation.name);
    }
    times.push(elapsedMs);
    heaps.push(heapKiB);
  }
  return { count: warmupCount, medianMs: median(times), medianHeapKiB: median(heaps) };
};

// ---- the benchmark ---------------------------------------------------------

const corpusDirectory = process.argv[2] ?? "formalisms";
if (!fs.existsSync(corpusDirectory)) {
  console.error("bench: no corpus directory at " + corpusDirectory + " - refusing to measure nothing");
  process.exit(1);
}

const files = corpusLayerFiles(corpusDirectory);
if (files.length === 0) {
  console.error("bench: no layer files under " + corpusDirectory + " - refusing to measure nothing");
  process.exit(1);
}

let failed = 0;
const operations: readonly BenchOperation[] = [
  {
    name: "compile",
    noun: "corpus files",
    run: () => {
      compileCorpus(files);
      return files.length;
    },
  },
  {
    name: "assemble",
    noun: "layers",
    run: () => Object.keys(makeSpace(compileCorpus(files)).layers).length,
  },
  {
    name: "closure",
    noun: "addresses",
    run: () => {
      const space = makeSpace(compileCorpus(files));
      const addresses = addressesOf(space.layers);
      let closures = 0;
      for (const [layer, segments] of addresses) {
        closures += space.closure({ layer, path: segments }).length;
      }
      return closures > 0 ? addresses.length : 0;
    },
  },
  {
    name: "read",
    noun: "reads",
    run: () => {
      const space = makeSpace(compileCorpus(files));
      return readsOf(space, addressesOf(space.layers));
    },
  },
  {
    name: "desugar",
    noun: "layers",
    run: () => {
      const space = makeSpace(compileCorpus(files));
      desugarSpace(space);
      return Object.keys(space.layers).length;
    },
  },
];

for (const operation of operations) {
  try {
    const sampled = measure(operation);
    console.log(
      "bench: " + operation.name + " " + sampled.count + " " + operation.noun +
      " - median " + sampled.medianMs.toFixed(1) + " ms, " + sampled.medianHeapKiB.toFixed(0) + " KiB heap growth, over " + SAMPLES + " samples",
    );
  } catch (error) {
    failed += 1;
    console.log("bench: " + operation.name + " FAILED: " + String(error));
  }
}
console.log("bench: " + operations.length + " operations measured, " + failed + " failed");
if (failed > 0) process.exitCode = 1;
