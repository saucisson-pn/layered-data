#!/usr/bin/env node
// Gate: node-kernel-mutation-threshold (issue 21, react flavor,
// ADR-0012). A zero-dependency mutation audit of the kernel
// (src/domain/**), run periodically per ADR-0008 E6 - never as a
// per-commit gate. Each mutant is a single operator replacement made
// outside strings and comments; the harness suite re-runs per mutant
// and a mutant is killed when the run fails or times out. The
// killed/total score must meet the threshold declared in gates.yaml
// (measured and documented in docs/gates.md). Exit 0 = pass, 1 = fail.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  discoverFiles,
  readGate,
  REPOSITORY_ROOT,
} from "./gates_manifest.mjs";

const GATE_ID = "node-kernel-mutation-threshold";

/** Single-replacement operator mutations, longest match first. */
const MUTATIONS = [
  ["===", "!=="],
  ["!==", "==="],
  [">=", "<"],
  ["<=", ">"],
  ["&&", "||"],
  ["||", "&&"],
  [">", "<="],
  ["<", ">="],
];

function parseArguments(argv) {
  let root = REPOSITORY_ROOT;
  let reportPath = null;
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--root") {
      root = path.resolve(argv[index + 1]);
      index += 1;
    } else if (argv[index] === "--report") {
      reportPath = path.resolve(argv[index + 1]);
      index += 1;
    } else {
      throw new Error(`kernel_mutate: unknown argument: ${argv[index]}`);
    }
  }
  return { root, reportPath };
}

/**
 * Find every mutable operator occurrence in code, skipping line
 * comments, block comments and string/template literals (template
 * interpolations are treated as string - a documented blind spot that
 * only ever removes mutants, never fabricates kills).
 */
export function findMutableOperators(source) {
  const occurrences = [];
  let state = "code";
  let index = 0;
  while (index < source.length) {
    const char = source[index];
    const next = source[index + 1];
    if (state === "code") {
      if (char === "/" && next === "/") {
        state = "line-comment";
        index += 2;
        continue;
      }
      if (char === "/" && next === "*") {
        state = "block-comment";
        index += 2;
        continue;
      }
      if (char === "'" || char === '"' || char === "`") {
        state = char;
        index += 1;
        continue;
      }
      let matched = null;
      for (const [from] of MUTATIONS) {
        if (source.startsWith(from, index)) {
          matched = from;
          break;
        }
      }
      if (matched !== null) {
        occurrences.push({ index, length: matched.length, from: matched });
        index += matched.length;
        continue;
      }
      index += 1;
      continue;
    }
    if (state === "line-comment") {
      if (char === "\n") state = "code";
      index += 1;
      continue;
    }
    if (state === "block-comment") {
      if (char === "*" && next === "/") {
        state = "code";
        index += 2;
      } else {
        index += 1;
      }
      continue;
    }
    // String states: ' " `
    if (char === "\\") {
      index += 2;
      continue;
    }
    if (char === state) state = "code";
    index += 1;
  }
  return occurrences;
}

function replacementFor(from) {
  const entry = MUTATIONS.find(([candidate]) => candidate === from);
  return entry[1];
}

function copyTree({ sourceDirectory, targetDirectory }) {
  fs.mkdirSync(targetDirectory, { recursive: true });
  for (const entry of fs.readdirSync(sourceDirectory, { withFileTypes: true })) {
    const from = path.join(sourceDirectory, entry.name);
    const to = path.join(targetDirectory, entry.name);
    if (entry.isDirectory()) copyTree({ sourceDirectory: from, targetDirectory: to });
    else fs.copyFileSync(from, to);
  }
}

/** Run the harness suite against a mutated tree; killed = nonzero exit or timeout. */
function mutantKilled({ root, mutant, harnessGlob, timeoutMs }) {
  const workDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "kernel-mutant-"));
  try {
    copyTree({ sourceDirectory: path.join(root, "src"), targetDirectory: path.join(workDirectory, "src") });
    copyTree({ sourceDirectory: path.join(root, "harnesses"), targetDirectory: path.join(workDirectory, "harnesses") });
    const mutatedPath = path.join(workDirectory, mutant.file);
    const original = fs.readFileSync(mutatedPath, "utf8");
    const mutated =
      original.slice(0, mutant.index) +
      replacementFor(mutant.from) +
      original.slice(mutant.index + mutant.length);
    fs.writeFileSync(mutatedPath, mutated);
    const harnessFiles = discoverFiles({ root: workDirectory, glob: harnessGlob });
    // Strip NODE_TEST_CONTEXT: inherited from a test-runner parent, it
    // makes this spawned `node --test` skip running (recursive run guard).
    const childEnvironment = { ...process.env };
    delete childEnvironment.NODE_TEST_CONTEXT;
    const run = spawnSync(
      process.execPath,
      ["--test", ...harnessFiles.map((file) => path.join(workDirectory, file))],
      { cwd: workDirectory, encoding: "utf8", timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024, env: childEnvironment },
    );
    return run.status !== 0 || run.signal !== null;
  } finally {
    fs.rmSync(workDirectory, { recursive: true, force: true });
  }
}

function main() {
  const { root, reportPath } = parseArguments(process.argv.slice(2));
  const gate = readGate({ root, gateId: GATE_ID });
  if (!gate.enabled) {
    console.log(`${GATE_ID}: disabled in gates.yaml - nothing to enforce`);
    return 0;
  }
  const threshold = Number(gate.parameters.threshold);
  const sourceGlob = String(gate.parameters.source_glob);
  const harnessGlob = String(gate.parameters.harness_glob);
  const timeoutMs = Number(gate.parameters.timeout_ms);
  const sourceFiles = discoverFiles({ root, glob: sourceGlob });
  if (sourceFiles.length === 0) {
    console.log(`${GATE_ID}: 0 files matched ${sourceGlob} (kernel not landed yet) - nothing to mutate`);
    return 0;
  }
  const mutants = [];
  for (const file of sourceFiles) {
    const source = fs.readFileSync(path.join(root, file), "utf8");
    for (const occurrence of findMutableOperators(source)) {
      mutants.push({ file, ...occurrence });
    }
  }
  if (mutants.length === 0) {
    console.log(`${GATE_ID}: 0 mutable operators found - nothing to mutate`);
    return 0;
  }
  const survivors = [];
  let killed = 0;
  for (const mutant of mutants) {
    if (mutantKilled({ root, mutant, harnessGlob, timeoutMs })) {
      killed += 1;
    } else {
      survivors.push({ file: mutant.file, from: mutant.from, to: replacementFor(mutant.from) });
    }
  }
  const score = killed / mutants.length;
  const passed = score >= threshold;
  console.log(
    `${GATE_ID}: ${killed}/${mutants.length} mutants killed - score ${(score * 100).toFixed(1)}% - threshold ${threshold * 100}% - ${passed ? "PASS" : "FAIL"}`,
  );
  for (const survivor of survivors) {
    console.log(`${GATE_ID}: survived ${survivor.file} ${survivor.from} -> ${survivor.to}`);
  }
  if (reportPath !== null) {
    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    fs.writeFileSync(
      reportPath,
      JSON.stringify(
        { gate: GATE_ID, source_glob: sourceGlob, total: mutants.length, killed, survivors, score, threshold, passed },
        null,
        2,
      ) + "\n",
    );
  }
  return passed ? 0 : 1;
}

// Run only as an entry point, never on import (the harness imports findMutableOperators).
if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
