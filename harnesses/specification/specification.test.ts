import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as path from "node:path";

// Registers the executable specification harness (rebuild plan items
// 12, 15 and 16) in the product test runner. The harness is an entry point - it
// reports to stdout and exits nonzero on failure - so the runner
// spawns it with the merged corpus and judges its report. The
// mutation pass is the acceptance of the issue: every obligation
// carries a property a deliberately wrong kernel fails, and the
// wrapper refuses any wrong kernel the properties missed.

void test("the specification harness passes its obligations, the corpus and the mutation pass", () => {
  const rootDirectory = path.resolve(import.meta.dirname, "..", "..");
  const harnessPath = path.join(rootDirectory, "harnesses", "specification", "harness.ts");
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
  assert.equal(result.status, 0, "the specification harness failed:\n" + report);

  const lines = (result.stdout ?? "").split("\n");
  const corpusLine = lines.find((line) => line.startsWith("corpus: "));
  assert.ok(corpusLine !== undefined, "the corpus pass did not report:\n" + report);
  // The loud SKIP of the harness must fail this test: the corpus of
  // item 10 is merged, a skipped corpus pass is a regression.
  assert.match(corpusLine, /^corpus: \d+ layer files parsed and assembled/, "the corpus pass was skipped:\n" + report);
  const mutationLine = lines.find((line) => line.startsWith("mutations: "));
  assert.ok(mutationLine !== undefined, "the mutation pass did not report:\n" + report);
  assert.match(
    mutationLine,
    /^mutations: \d+ wrong kernels, \d+ caught, 0 missed$/,
    "the mutation pass reported missed wrong kernels:\n" + report,
  );
  // The display pass (item 16) reports over the corpus lenses: a
  // silent SKIP must fail this test the same way.
  const displayLine = lines.find((line) => line.startsWith("display: "));
  assert.ok(displayLine !== undefined, "the display pass did not report:\n" + report);
  assert.match(
    displayLine,
    /^display: \d+ lenses, \d+ drawing entries \(\d+ guarded, \d+ multi-glyph\), the dinner dresses \d+ of \d+ vertices, \d+ guarded$/,
    "the display pass was skipped or malformed:\n" + report,
  );
  const reportLine = lines.find((line) => line.startsWith("passed: "));
  assert.ok(reportLine !== undefined, "the harness did not print its report:\n" + report);
  assert.match(reportLine, /^passed: \d+, failed: 0$/, "the harness reported failures:\n" + report);
});
