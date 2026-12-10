import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { CORPUS_SUBDIRECTORIES } from "./corpus.ts";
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
  const [nodeMajor = 0, nodeMinor = 0] = process.versions.node.split(".").map(Number);
  const stripTypesNeeded = nodeMajor < 23 || (nodeMajor === 23 && nodeMinor < 6);
  const harnessArguments = [
    ...(stripTypesNeeded ? ["--experimental-strip-types"] : []),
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
  // item 10 is merged, a skipped corpus pass is a regression. The
  // count must match the corpus on disk exactly - a partially absent
  // corpus is a regression, not a smaller green.
  const corpusFiles = [...CORPUS_SUBDIRECTORIES].flatMap((directory) => {
    const directoryPath = path.join(corpusDirectory, directory);
    return fs.existsSync(directoryPath) ? fs.readdirSync(directoryPath).filter((entry) => entry.endsWith(".ld")) : [];
  });
  assert.match(corpusLine, new RegExp("^corpus: " + corpusFiles.length + " layer files parsed and compiled"), "the corpus pass was skipped or shrank:\n" + report);
  const reportLine = lines.find((line) => line.startsWith("passed: "));
  assert.ok(reportLine !== undefined, "the harness did not print its report:\n" + report);
  assert.match(reportLine, /^passed: \d+, failed: 0$/, "the harness reported failures:\n" + report);
});
