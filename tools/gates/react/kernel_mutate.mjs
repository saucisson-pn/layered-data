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
  MAX_OUTPUT_BUFFER_BYTES,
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

/** Quote characters that open a string/template literal. */
const STRING_QUOTES = new Set(["'", '"', "`"]);

/** Return the index just past the line comment starting at index. */
function skipLineComment({ source, index }) {
  const newline = source.indexOf("\n", index);
  return newline === -1 ? source.length : newline + 1;
}

/** Return the index just past the block comment starting at index. */
function skipBlockComment({ source, index }) {
  const end = source.indexOf("*/", index);
  return end === -1 ? source.length : end + 2;
}

/** Return the index just past the quoted literal opening at index. */
function skipQuoted({ source, index, quote }) {
  let cursor = index + 1;
  while (cursor < source.length) {
    if (source[cursor] === "\\") {
      cursor += 2;
      continue;
    }
    if (source[cursor] === quote) return cursor + 1;
    cursor += 1;
  }
  return cursor;
}

/**
 * Match one mutable operator at index, longest first. The ">" of an
 * arrow function "=>" is never mutable: rewriting it is a syntax error,
 * and a syntax error must not count as a killed mutant.
 */
function matchOperator({ source, index }) {
  for (const [from] of MUTATIONS) {
    if (!source.startsWith(from, index)) continue;
    if ((from === ">" || from === ">=") && source[index - 1] === "=") continue;
    return { from, length: from.length };
  }
  return null;
}

/**
 * Find every mutable operator occurrence in code, skipping line
 * comments, block comments and string/template literals (template
 * interpolations are treated as string - a documented blind spot that
 * only ever removes mutants, never fabricates kills). The ">" of an
 * arrow function "=>" is never mutable either: rewriting it is a
 * syntax error, and a syntax error must not count as a killed mutant.
 */
export function findMutableOperators(source) {
  const occurrences = [];
  let index = 0;
  while (index < source.length) {
    const char = source[index];
    const next = source[index + 1];
    if (char === "/" && next === "/") {
      index = skipLineComment({ source, index: index + 2 });
      continue;
    }
    if (char === "/" && next === "*") {
      index = skipBlockComment({ source, index: index + 2 });
      continue;
    }
    if (STRING_QUOTES.has(char)) {
      index = skipQuoted({ source, index, quote: char });
      continue;
    }
    const matched = matchOperator({ source, index });
    if (matched !== null) {
      occurrences.push({ index, length: matched.length, from: matched.from });
      index += matched.length;
      continue;
    }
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

/**
 * Run the harness suite against a mutated tree; killed = nonzero exit
 * or timeout. A runner that fails to spawn throws - a spawn error must
 * fail the gate closed, never count as a kill.
 */
function mutantKilled({ root, mutant, harnessGlob, timeoutMilliseconds }) {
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
      {
        cwd: workDirectory,
        encoding: "utf8",
        timeout: timeoutMilliseconds,
        maxBuffer: MAX_OUTPUT_BUFFER_BYTES,
        env: childEnvironment,
      },
    );
    if (run.error !== undefined) {
      throw new Error("kernel_mutate: harness runner failed to spawn", { cause: run.error });
    }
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
  const timeoutMilliseconds = Number(gate.parameters.timeout_ms);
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
    if (mutantKilled({ root, mutant, harnessGlob, timeoutMilliseconds })) {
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
