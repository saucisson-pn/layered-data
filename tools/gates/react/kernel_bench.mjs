#!/usr/bin/env node
// Gate: node-kernel-benchmarks (issue 21, react flavor, ADR-0012).
// Kernel micro-benchmarks, run under `node --expose-gc` - the gate
// refuses to run without the flag, and calls gc() before every
// measurement so each module is timed on a collected heap. Every
// exported function of every src/domain/** module is timed with the
// first probe argument list that does not throw. Zero dependency.
// Exit 0 = ran, 1 = refused (no --expose-gc) or a module failed to load.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { discoverFiles, readGate, REPOSITORY_ROOT } from "./gates_manifest.mjs";

const GATE_ID = "node-kernel-benchmarks";

/** Probe argument lists, tried in order; the first non-throwing one is timed. */
const PROBE_ARGUMENTS = [
  [0, 0],
  ["", ""],
  [{}, {}],
  [null, null],
  [true, false],
  [[], []],
  [],
];

function parseArguments(argv) {
  let root = REPOSITORY_ROOT;
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--root") {
      root = path.resolve(argv[index + 1]);
      index += 1;
    } else {
      throw new Error(`kernel_bench: unknown argument: ${argv[index]}`);
    }
  }
  return { root };
}

function timeFunction({ fn, args, measureMs }) {
  for (const candidate of [1000, 10000]) {
    for (let iteration = 0; iteration < candidate; iteration += 1) fn(...args);
  }
  globalThis.gc();
  let iterations = 0;
  const start = performance.now();
  while (performance.now() - start < measureMs) {
    fn(...args);
    iterations += 1;
  }
  const elapsedMs = performance.now() - start;
  globalThis.gc();
  return iterations / (elapsedMs / 1000);
}

async function main() {
  const { root } = parseArguments(process.argv.slice(2));
  if (typeof globalThis.gc !== "function") {
    console.log(`${GATE_ID}: refusing to run - start node with --expose-gc`);
    return 1;
  }
  const gate = readGate({ root, gateId: GATE_ID });
  if (!gate.enabled) {
    console.log(`${GATE_ID}: disabled in gates.yaml - nothing to run`);
    return 0;
  }
  const sourceGlob = String(gate.parameters.source_glob);
  const measureMs = Number(gate.parameters.measure_ms);
  const sourceFiles = discoverFiles({ root, glob: sourceGlob });
  if (sourceFiles.length === 0) {
    console.log(`${GATE_ID}: 0 files matched ${sourceGlob} (kernel not landed yet) - no benchmarks registered`);
    return 0;
  }
  for (const file of sourceFiles) {
    const module = await import(pathToFileURL(path.join(root, file)).href);
    for (const [name, exported] of Object.entries(module)) {
      if (typeof exported !== "function") continue;
      const args = PROBE_ARGUMENTS.find((candidate) => {
        try {
          exported(...candidate);
          return true;
        } catch {
          return false;
        }
      });
      if (args === undefined) {
        console.log(`BENCH ${file} ${name} skipped (no probe arguments callable)`);
        continue;
      }
      const opsPerSecond = timeFunction({ fn: exported, args, measureMs });
      console.log(`BENCH ${file} ${name} ${opsPerSecond.toFixed(0)} ops/sec`);
    }
  }
  return 0;
}

// Run only as an entry point, never on import.
if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(await main());
}
