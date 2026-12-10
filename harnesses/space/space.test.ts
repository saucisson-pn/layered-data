import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as path from "node:path";

// Registers the space kernel harness (rebuild plan item 13) in the
// product test runner. The harness is an entry point - it reports to
// stdout and exits nonzero on failure - so the runner spawns it with
// the merged corpus and judges its report. The oracle pass of the
// harness (the conformance measurements C1 to C4 against the
// original repository) needs the reference repository: CI runs the
// chain without it, the harness skips it loudly, and this wrapper
// tolerates the loud skip and nothing else.

void test("the space kernel harness passes over its dedicated spaces and the merged corpus", () => {
  const rootDirectory = path.resolve(import.meta.dirname, "..", "..");
  const harnessPath = path.join(rootDirectory, "harnesses", "space", "harness.ts");
  const corpusDirectory = path.join(rootDirectory, "formalisms");
  // Node runs the harness through native type stripping: the flag is
  // needed before 23.6, default behavior after.
  const NODE_TYPE_STRIPPING_DEFAULT_MAJOR = 23;
  const nodeMajor = Number.parseInt(process.versions.node, 10);
  const harnessArguments = [
    ...(nodeMajor < NODE_TYPE_STRIPPING_DEFAULT_MAJOR ? ["--experimental-strip-types"] : []),
    harnessPath,
    corpusDirectory,
  ];
  const result = spawnSync(process.execPath, harnessArguments, { encoding: "utf8" });
  const report = (result.stdout ?? "") + (result.stderr ?? "");
  assert.notEqual(result.status, null, "the harness process did not report a status:\n" + report);
  assert.equal(result.status, 0, "the space kernel harness failed:\n" + report);

  const lines = (result.stdout ?? "").split("\n");
  const corpusLine = lines.find((line) => line.startsWith("corpus: "));
  assert.ok(corpusLine !== undefined, "the corpus pass did not report:\n" + report);
  // The loud SKIP of the harness must fail this test: the corpus of
  // item 10 is merged, a skipped corpus pass is a regression.
  assert.match(corpusLine, /^corpus: \d+ layer files parsed and assembled/, "the corpus pass was skipped:\n" + report);
  const oracleLine = lines.find((line) => line.startsWith("oracle: "));
  assert.ok(oracleLine !== undefined, "the oracle pass did not report:\n" + report);
  assert.ok(
    oracleLine.includes("0 mismatches") || oracleLine.includes("SKIPPED"),
    "the oracle pass reported mismatches:\n" + report,
  );
  const reportLine = lines.find((line) => line.startsWith("passed: "));
  assert.ok(reportLine !== undefined, "the harness did not print its report:\n" + report);
  assert.match(reportLine, /^passed: \d+, failed: 0$/, "the harness reported failures:\n" + report);
});
