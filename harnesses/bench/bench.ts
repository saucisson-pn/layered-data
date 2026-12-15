// The kernel benchmark harness (rebuild plan item 17; the
// versioned-resolution workloads of the versioning milestone's
// re-pin item, the original's versioned-resolution bench).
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
//
// The versioned operations run over synthetic assemblies shaped like
// the versioning judges' diamonds and cycles (the built-in corpus
// carries no pins - versions belong to the shared store's
// formalisms, the corpus is plain data), and the pinned-major
// resolution is measured over the in-memory store so the resolver's
// walk of the version records is measured isolated from I/O.

import * as fs from "node:fs";
import * as path from "node:path";

import { asLayerName, asLayerPath } from "../../src/domain/identifiers.ts";
import { isDictionary, LayerReference, type Address, type RawTree, type RawValue } from "../../src/domain/addresses.ts";
import { userFormalismName } from "../../src/domain/formalismNames.ts";
import { parseLanguage } from "../../src/domain/language/parser.ts";
import { compileLanguage } from "../../src/domain/language/compiler.ts";
import { expandCitations } from "../../src/domain/language/citations.ts";
import { makeSpace, type Space } from "../../src/domain/space.ts";
import { desugarSpace } from "../../src/domain/desugaring.ts";
import {
  closureMajorCycles,
  detectVersionConflicts,
  layerClosurePaths,
  measuredFingerprintsOf,
} from "../../src/domain/versioning.ts";
import { measureRepinImpact } from "../../src/domain/repin.ts";
import { createMemoryStore } from "../../server/infrastructure/store/memory.ts";
import {
  asSemVerString,
  buildFormalismVersionRecord,
  formalismVersionStoreKey,
  formalismVersionToJson,
} from "../../server/models/formalismVersions.ts";
import { resolveBareName, resolvePinnedName } from "../../server/services/versioning.ts";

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
 * measured count, and the noun the count names. The workload may be
 * asynchronous - the resolution bench crosses the store contract -
 * and the count must be identical on every run: a nondeterministic
 * workload is refused, not measured. */
interface BenchOperation {
  readonly name: string;
  readonly noun: string;
  readonly run: () => number | Promise<number>;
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

const measure = async (operation: BenchOperation): Promise<Sampled> => {
  if (gc === undefined) {
    throw new Error("the collector is not exposed: run with --expose-gc");
  }
  // One warmup call outside the samples: the first execution pays
  // the parser's and the compiler's lazy compilation, the samples
  // measure the settled kernel.
  const warmupCount = await operation.run();
  const times: number[] = [];
  const heaps: number[] = [];
  for (let index = 0; index < SAMPLES; index++) {
    settle();
    const heapBefore = heapUsed();
    const started = process.hrtime.bigint();
    const count = await operation.run();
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

// ---- the versioned workloads ------------------------------------------------
//
// Synthetic assemblies shaped like the versioning judges' diamonds
// and cycles: the built-in corpus carries no pins (versions belong
// to the shared store's formalisms), so the versioned walks are
// measured over deterministic assemblies whose conflicts and cycles
// are counted, and the pinned-major resolution over the in-memory
// store, isolated from I/O.

const DIAMOND_MOTIF_COUNT = 40;
const RESOLUTION_MAJORS = 5;
const RESOLUTION_MINOR_COUNT = 8;
const RESOLUTION_ITERATIONS = 12;

/** One pinned layer reference, the grammar's shape. */
const pinnedReference = ({ layer, major }: { layer: string; major: number }): LayerReference =>
  new LayerReference({ layer: asLayerName(layer), major });

/** The synthetic diamond corpus: per motif, a root pinned at two
 * divergent majors by two branches an apex joins - the diamond the
 * conflict detector must find, once per motif, with data keys at
 * every level so the observation walk measures real reads. */
const diamondCorpusTrees = (): Record<string, RawTree> => {
  const trees: Record<string, RawTree> = {};
  for (let motif = 0; motif < DIAMOND_MOTIF_COUNT; motif++) {
    const root = `vf${motif}`;
    const left = `vl${motif}`;
    const right = `vr${motif}`;
    const apex = `vx${motif}`;
    trees[root] = { mark: motif, memo: `motif ${motif}`, nested: { depth: motif } };
    trees[left] = { refines: [pinnedReference({ layer: root, major: 1 })], slot: motif };
    trees[right] = { refines: [pinnedReference({ layer: root, major: 2 })], slot: motif };
    trees[apex] = { refines: [new LayerReference({ layer: asLayerName(left) }), new LayerReference({ layer: asLayerName(right) })], slot: motif };
  }
  return trees;
};

/** The synthetic cycle corpus: three layers in a pinned major cycle
 * behind an entry layer - the acyclicity detector's workload. */
const cycleCorpusTrees = (): Record<string, RawTree> => ({
  vcx: { refines: [pinnedReference({ layer: "vcy", major: 4 })], mark: 1 },
  vcy: { refines: [pinnedReference({ layer: "vcz", major: 2 })], mark: 2 },
  vcz: { refines: [pinnedReference({ layer: "vcx", major: 3 })], mark: 3 },
  ventry: { refines: [pinnedReference({ layer: "vcx", major: 3 })], mark: 4 },
});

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
    run: () => Object.keys(makeSpace({ trees: compileCorpus(files) }).layers).length,
  },
  {
    name: "closure",
    noun: "addresses",
    run: () => {
      const space = makeSpace({ trees: compileCorpus(files) });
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
      const space = makeSpace({ trees: compileCorpus(files) });
      return readsOf(space, addressesOf(space.layers));
    },
  },
  {
    name: "desugar",
    noun: "layers",
    run: () => {
      const space = makeSpace({ trees: compileCorpus(files) });
      desugarSpace(space);
      return Object.keys(space.layers).length;
    },
  },
  {
    // The LRef closure walk over the real corpus, pins carried: the
    // walk the conflict and cycle detectors ride.
    name: "version-closure",
    noun: "closure entries",
    run: () => {
      const space = makeSpace({ trees: compileCorpus(files) });
      let entries = 0;
      for (const layerName of Object.keys(space.layers)) {
        entries += layerClosurePaths({ space, layer: asLayerName(layerName) }).length;
      }
      return entries;
    },
  },
  {
    // The diamond rule over the synthetic pinned corpus: the
    // uniqueness check must find every motif's conflict.
    name: "version-conflicts",
    noun: "conflicts",
    run: () => {
      const space = makeSpace({ trees: diamondCorpusTrees() });
      const conflicts = detectVersionConflicts({ space });
      if (conflicts.length !== DIAMOND_MOTIF_COUNT) {
        throw new Error("the conflict detector found " + conflicts.length + " conflicts, expected " + DIAMOND_MOTIF_COUNT);
      }
      return conflicts.length;
    },
  },
  {
    // The acyclicity rule over the synthetic cycle corpus: the
    // major-graph detector must find the pinned cycle.
    name: "version-cycles",
    noun: "cycles",
    run: () => {
      const space = makeSpace({ trees: cycleCorpusTrees() });
      const cycles = closureMajorCycles({ space, layer: asLayerName("ventry") });
      if (cycles.length !== 1) {
        throw new Error("the cycle detector found " + cycles.length + " cycles, expected 1");
      }
      return cycles.length;
    },
  },
  {
    // The dump measurement over the synthetic pinned corpus: the
    // fingerprint the drift policing compares.
    name: "version-fingerprint",
    noun: "fingerprints",
    run: () => {
      const space = makeSpace({ trees: diamondCorpusTrees() });
      const names = Object.keys(space.layers).map(asLayerName);
      const measured = measuredFingerprintsOf({ space, layers: names });
      if (Object.keys(measured).length !== names.length) {
        throw new Error("the fingerprint measurement missed layers");
      }
      return names.length;
    },
  },
  {
    // The re-pin harness over the synthetic pinned corpus: the
    // per-dependent impact rows with a target tree that adds a key.
    name: "repin-impact",
    noun: "impact rows",
    run: () => {
      const space = makeSpace({ trees: diamondCorpusTrees() });
      let rows = 0;
      for (let motif = 0; motif < DIAMOND_MOTIF_COUNT; motif++) {
        const root = `vf${motif}`;
        const impacts = measureRepinImpact({
          space,
          formalism: asLayerName(root),
          fromMajor: 1,
          toMajor: 2,
          targetTree: { mark: motif, memo: `motif ${motif}`, nested: { depth: motif }, bonus: motif },
        });
        rows += impacts.length;
      }
      return rows;
    },
  },
  {
    // The pinned-major resolution over the in-memory store: the
    // resolver's walk of the version records, bare and pinned, the
    // cost the uniqueness and drift policing add to every assembly.
    name: "version-resolve",
    noun: "resolutions",
    run: async () => {
      const store = createMemoryStore();
      const name = userFormalismName({ owner: "bench", layer: "formalism" });
      for (let major = 1; major <= RESOLUTION_MAJORS; major++) {
        for (let minor = 0; minor < RESOLUTION_MINOR_COUNT; minor++) {
          const semver = asSemVerString({ value: `${major}.${minor}.0` });
          const record = buildFormalismVersionRecord({
            name,
            semver,
            source: `layer ${name} { mark = ${minor} }`,
            frozenAt: "2026-12-12T00:00:00.000Z",
            dumpFingerprint: null,
          });
          await store.set({ key: formalismVersionStoreKey({ name, semver }), value: formalismVersionToJson(record) });
        }
      }
      let resolutions = 0;
      for (let iteration = 0; iteration < RESOLUTION_ITERATIONS; iteration++) {
        const bare = await resolveBareName({ store, name });
        if (bare === null) {
          throw new Error("the bare resolution found nothing");
        }
        resolutions += 1;
        for (let major = 1; major <= RESOLUTION_MAJORS; major++) {
          const pinned = await resolvePinnedName({ store, name, major });
          if (pinned === null) {
            throw new Error("the pinned resolution found nothing");
          }
          resolutions += 1;
        }
      }
      return resolutions;
    },
  },
];

for (const operation of operations) {
  try {
    const sampled = await measure(operation);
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
