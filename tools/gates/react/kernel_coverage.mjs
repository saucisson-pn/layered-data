#!/usr/bin/env node
// Gate: node-kernel-coverage-floor (issue 21, react flavor, ADR-0012).
// Runs the harness suite under NODE_V8_COVERAGE, computes per-line
// coverage of every file under each declared kernel area
// (src/domain/**, src/application/**) from V8 block coverage, and
// enforces the per-area floor from gates.yaml. Zero dependency.
// Exit 0 = pass, 1 = fail. An area with no files yet reports 0 files
// and passes - the floor binds from the first matched file (documented
// in docs/gates.md); the threshold itself is never weakened.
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

const GATE_ID = "node-kernel-coverage-floor";

function parseArguments(argv) {
  let root = REPOSITORY_ROOT;
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--root") {
      root = path.resolve(argv[index + 1]);
      index += 1;
    } else {
      throw new Error(`kernel_coverage: unknown argument: ${argv[index]}`);
    }
  }
  return { root };
}

/** Covered/coverable line counts of one source file from V8 ranges. */
export function lineStats({ source, ranges }) {
  const lines = source.split("\n");
  const starts = [];
  let offset = 0;
  for (const line of lines) {
    starts.push(offset);
    offset += line.length + 1;
  }
  let covered = 0;
  let coverable = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const lineStart = starts[index];
    const lineEnd = lineStart + lines[index].length;
    let innermost = null;
    let intersects = false;
    for (const range of ranges) {
      if (range.startOffset < lineEnd && range.endOffset > lineStart) {
        intersects = true;
        const size = range.endOffset - range.startOffset;
        if (innermost === null || size < innermost.size) {
          innermost = { size, count: range.count };
        }
      }
    }
    if (intersects) {
      coverable += 1;
      if (innermost.count > 0) covered += 1;
    }
  }
  return { covered, coverable };
}

/** A file the suite never loaded: every non-blank line is coverable, none covered. */
function unloadedLineStats(source) {
  const coverable = source.split("\n").filter((line) => line.trim() !== "").length;
  return { covered: 0, coverable };
}

function collectRanges({ coverageDirectory }) {
  const rangesByPath = new Map();
  for (const name of fs.readdirSync(coverageDirectory)) {
    if (!name.endsWith(".json")) continue;
    const report = JSON.parse(
      fs.readFileSync(path.join(coverageDirectory, name), "utf8"),
    );
    for (const script of report.result) {
      if (!script.url.startsWith("file://")) continue;
      const filePath = fileURLToPath(script.url);
      const ranges = rangesByPath.get(filePath) ?? [];
      for (const fn of script.functions) {
        for (const range of fn.ranges) ranges.push(range);
      }
      rangesByPath.set(filePath, ranges);
    }
  }
  return rangesByPath;
}

function main() {
  const { root } = parseArguments(process.argv.slice(2));
  const gate = readGate({ root, gateId: GATE_ID });
  if (!gate.enabled) {
    console.log(`${GATE_ID}: disabled in gates.yaml - nothing to enforce`);
    return 0;
  }
  const floor = Number(gate.parameters.floor);
  const areas = gate.parameters.areas;
  const harnessGlob = String(gate.parameters.harness_glob);
  if (!Array.isArray(areas) || !(floor > 0 && floor <= 1)) {
    throw new Error(`${GATE_ID}: invalid parameters in gates.yaml`);
  }
  const harnessFiles = discoverFiles({ root, glob: harnessGlob });
  const coverageDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "kernel-coverage-"));
  // NODE_TEST_CONTEXT marks a test-runner child; inheriting it makes the
  // spawned `node --test` refuse to run (recursive run guard) when this
  // gate itself runs under a test - strip it so the suite always runs.
  const childEnvironment = { ...process.env, NODE_V8_COVERAGE: coverageDirectory };
  delete childEnvironment.NODE_TEST_CONTEXT;
  const run = spawnSync(
    process.execPath,
    ["--test", ...harnessFiles.map((file) => path.join(root, file))],
    {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      env: childEnvironment,
    },
  );
  if (run.status !== 0) {
    console.log(`${GATE_ID}: harness suite is red - coverage gate fails closed`);
    console.log(run.stdout);
    console.log(run.stderr);
    return 1;
  }
  const rangesByPath = collectRanges({ coverageDirectory });
  fs.rmSync(coverageDirectory, { recursive: true, force: true });
  let failed = false;
  for (const area of areas) {
    const files = discoverFiles({ root, glob: String(area.glob) });
    if (files.length === 0) {
      console.log(`${GATE_ID}: area "${area.name}" - 0 files matched ${area.glob} (kernel not landed yet)`);
      continue;
    }
    let covered = 0;
    let coverable = 0;
    for (const file of files) {
      const absolute = path.join(root, file);
      const source = fs.readFileSync(absolute, "utf8");
      const stats = rangesByPath.has(absolute)
        ? lineStats({ source, ranges: rangesByPath.get(absolute) })
        : unloadedLineStats(source);
      covered += stats.covered;
      coverable += stats.coverable;
      const percent = stats.coverable === 0 ? 100 : (100 * stats.covered) / stats.coverable;
      console.log(`${GATE_ID}: ${area.name} ${file} ${percent.toFixed(1)}% (${stats.covered}/${stats.coverable})`);
    }
    const percent = coverable === 0 ? 100 : (100 * covered) / coverable;
    const passed = percent >= floor * 100;
    console.log(
      `${GATE_ID}: area "${area.name}" coverage ${percent.toFixed(1)}% - floor ${floor * 100}% - ${passed ? "PASS" : "FAIL"}`,
    );
    if (!passed) failed = true;
  }
  return failed ? 1 : 0;
}

// Run only as an entry point, never on import (the harness imports lineStats).
if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
