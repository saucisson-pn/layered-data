import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as path from "node:path";

// Registers the kernel benchmark harness (rebuild plan item 17,
// extended with the versioned-resolution workloads of the
// versioning milestone's re-pin item) in the product test runner.
// The harness is an entry point - it reports to stdout and exits
// nonzero on failure - so the runner spawns it with the exposed
// garbage collector and judges its report. The bench is a
// measurement, not a threshold: this wrapper pins the report's
// shape (every operation measured, none failed), never a number -
// a slow runner is not a failure.

void test("the kernel benchmark harness measures its operations over the merged corpus", () => {
  const rootDirectory = path.resolve(import.meta.dirname, "..", "..");
  const harnessPath = path.join(rootDirectory, "harnesses", "bench", "bench.ts");
  const corpusDirectory = path.join(rootDirectory, "formalisms");
  // Node runs the harness through native type stripping: the flag is
  // needed before 23.6, default behavior after. The collector is
  // the point of the benchmark (item 17): --expose-gc always.
  const nodeMajor = Number.parseInt(process.versions.node, 10);
  const harnessArguments = [
    "--expose-gc",
    ...(nodeMajor < 23 ? ["--experimental-strip-types"] : []),
    harnessPath,
    corpusDirectory,
  ];
  const result = spawnSync(process.execPath, harnessArguments, { encoding: "utf8" });
  const report = (result.stdout ?? "") + (result.stderr ?? "");
  assert.notEqual(result.status, null, "the bench process did not report a status:\n" + report);
  assert.equal(result.status, 0, "the kernel benchmark harness failed:\n" + report);

  const lines = (result.stdout ?? "").split("\n");
  const compileLine = lines.find((line) => line.startsWith("bench: compile "));
  assert.ok(compileLine !== undefined, "the compile benchmark did not report:\n" + report);
  assert.match(
    compileLine,
    /^bench: compile \d+ corpus files - median \d+\.\d ms, -?\d+ KiB heap growth, over \d+ samples$/,
    "the compile benchmark was skipped or malformed:\n" + report,
  );
  const operationLines = lines.filter((line) =>
    /^bench: [a-z-]+ \d+ [a-z ]+ - median \d+\.\d ms, -?\d+ KiB heap growth, over \d+ samples$/.test(line),
  );
  assert.equal(operationLines.length, 11, "a benchmark operation was skipped or malformed:\n" + report);
  const summaryLine = lines.find((line) => line.startsWith("bench: ") && line.includes(" operations measured"));
  assert.ok(summaryLine !== undefined, "the bench summary did not report:\n" + report);
  assert.match(
    summaryLine,
    /^bench: 11 operations measured, 0 failed$/,
    "the bench summary was skipped or reported failures:\n" + report,
  );
});
