import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as path from "node:path";

// Registers the .ld language harness (rebuild plan item 14) in the
// product test runner. The harness is an entry point - it reports to
// stdout and exits nonzero on failure - so the runner spawns it with
// the merged corpus and judges its report.

void test("the .ld language harness passes over its dedicated sources and the merged corpus", () => {
  const rootDirectory = path.resolve(import.meta.dirname, "..", "..");
  const harnessPath = path.join(rootDirectory, "harnesses", "language", "harness.ts");
  const corpusDirectory = path.join(rootDirectory, "formalisms");
  // Node runs the harness through native type stripping: the flag is
  // needed before 23.6, default behavior after.
  const nodeMajor = Number.parseInt(process.versions.node, 10);
  const harnessArguments = [
    ...(nodeMajor < 23 ? ["--experimental-strip-types"] : []),
    harnessPath,
    corpusDirectory,
  ];
  const result = spawnSync(process.execPath, harnessArguments, { encoding: "utf8" });
  const report = (result.stdout ?? "") + (result.stderr ?? "");
  assert.notEqual(result.status, null, "the harness process did not report a status:\n" + report);
  assert.equal(result.status, 0, "the language harness failed:\n" + report);

  const lines = (result.stdout ?? "").split("\n");
  const corpusLine = lines.find((line) => line.startsWith("corpus: "));
  assert.ok(corpusLine !== undefined, "the corpus pass did not report:\n" + report);
  // The loud SKIP of the harness must fail this test: the corpus of
  // item 10 is merged, a skipped corpus pass is a regression.
  assert.match(corpusLine, /^corpus: \d+ layer files parsed and compiled/, "the corpus pass was skipped:\n" + report);
  const reportLine = lines.find((line) => line.startsWith("passed: "));
  assert.ok(reportLine !== undefined, "the harness did not print its report:\n" + report);
  assert.match(reportLine, /^passed: \d+, failed: 0$/, "the harness reported failures:\n" + report);
});
