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
  MAX_OUTPUT_BUFFER_BYTES,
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

/** Line start offsets of a source text. */
function lineStarts(source) {
  const lines = source.split("\n");
  const starts = [];
  let offset = 0;
  for (const line of lines) {
    starts.push(offset);
    offset += line.length + 1;
  }
  return { lines, starts };
}

/**
 * The innermost range intersecting [lineStart, lineEnd), or null.
 * On a size tie the highest count wins, so the result never depends
 * on range order.
 */
function innermostRange({ ranges, lineStart, lineEnd }) {
  let innermost = null;
  for (const range of ranges) {
    if (range.startOffset < lineEnd && range.endOffset > lineStart) {
      const size = range.endOffset - range.startOffset;
      if (
        innermost === null ||
        size < innermost.size ||
        (size === innermost.size && range.count > innermost.count)
      ) {
        innermost = { size, count: range.count };
      }
    }
  }
  return innermost;
}

/** Covered/coverable line counts of one source file from one V8 range set. */
export function lineStats({ source, ranges }) {
  const { lines, starts } = lineStarts(source);
  let covered = 0;
  let coverable = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const innermost = innermostRange({
      ranges,
      lineStart: starts[index],
      lineEnd: starts[index] + lines[index].length,
    });
    if (innermost !== null) {
      coverable += 1;
      if (innermost.count > 0) covered += 1;
    }
  }
  return { covered, coverable };
}

/**
 * Covered/coverable line counts of one source file across every child
 * process's V8 range set: a line is coverable when any child's ranges
 * intersect it, and covered when any child's innermost range has a
 * nonzero count. Summing counts across children would misreport a
 * block one child executed and another reported as a zero-count range.
 */
export function mergeLineStats({ source, rangeSets }) {
  const { lines, starts } = lineStarts(source);
  let covered = 0;
  let coverable = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const lineStart = starts[index];
    const lineEnd = lineStart + lines[index].length;
    let intersects = false;
    let isCovered = false;
    for (const ranges of rangeSets) {
      const innermost = innermostRange({ ranges, lineStart, lineEnd });
      if (innermost !== null) {
        intersects = true;
        if (innermost.count > 0) isCovered = true;
      }
    }
    if (intersects) {
      coverable += 1;
      if (isCovered) covered += 1;
    }
  }
  return { covered, coverable };
}

/** A file the suite never loaded: every non-blank line is coverable, none covered. */
function unloadedLineStats(source) {
  const coverable = source.split("\n").filter((line) => line.trim() !== "").length;
  return { covered: 0, coverable };
}

/**
 * Collect V8 block-coverage ranges per file, as one range set per
 * child process report. `node --test` spawns one child per harness
 * file, each writing its own coverage JSON for the same sources; the
 * per-child sets are merged by mergeLineStats, never by summing
 * counts (a zero-count range from one child does not cancel another
 * child's execution of the same block).
 */
function collectRanges({ coverageDirectory }) {
  const rangeSetsByPath = new Map();
  for (const name of fs.readdirSync(coverageDirectory)) {
    if (!name.endsWith(".json")) continue;
    const report = JSON.parse(
      fs.readFileSync(path.join(coverageDirectory, name), "utf8"),
    );
    for (const script of report.result) {
      if (!script.url.startsWith("file://")) continue;
      const filePath = fileURLToPath(script.url);
      const rangeSets = rangeSetsByPath.get(filePath) ?? [];
      const ranges = [];
      for (const fn of script.functions) {
        for (const range of fn.ranges) ranges.push(range);
      }
      rangeSets.push(ranges);
      rangeSetsByPath.set(filePath, rangeSets);
    }
  }
  return rangeSetsByPath;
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
      maxBuffer: MAX_OUTPUT_BUFFER_BYTES,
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
        ? mergeLineStats({ source, rangeSets: rangesByPath.get(absolute) })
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

// Run only as an entry point, never on import (the harness imports its stats helpers).
if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
