// Harness for the kernel gates of issue 21: pins the manifest reader
// against the real gates.yaml and pins each gate's pass/fail behavior
// against fixture kernels built in a temp directory - a gate that
// cannot fail on a bad fixture is not a gate.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  MAX_OUTPUT_BUFFER_BYTES,
  parseManifest,
  readGate,
  REPOSITORY_ROOT,
} from "../../tools/gates/react/gates_manifest.mjs";
import { lineStats, mergeLineStats } from "../../tools/gates/react/kernel_coverage.mjs";
import { findMutableOperators } from "../../tools/gates/react/kernel_mutate.mjs";

const GATES_DIRECTORY = path.join(REPOSITORY_ROOT, "tools", "gates", "react");

/** Temp-directory prefix identifying the gate fixture roots. */
const FIXTURE_DIRECTORY_PREFIX = "kernel-gates-fixture-";

const FIXTURE_MANIFEST = `environments:
  - react
gates:
  - id: node-kernel-coverage-floor
    flavor: react
    enabled: true
    parameters:
      floor: 0.85
      harness_glob: "harnesses/**/*.test.*"
      areas:
        - name: domain
          glob: "src/domain/**/*.ts"
        - name: application
          glob: "src/application/**/*.ts"
  - id: node-kernel-mutation-threshold
    flavor: react
    enabled: true
    parameters:
      threshold: 0.8
      source_glob: "src/domain/**/*.ts"
      harness_glob: "harnesses/**/*.test.*"
      timeout_ms: 10000
  - id: node-kernel-benchmarks
    flavor: react
    enabled: true
    parameters:
      source_glob: "src/domain/**/*.ts"
      measure_ms: 50
`;

/** Build a fixture repository root in a temp directory. */
function makeFixture(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), FIXTURE_DIRECTORY_PREFIX));
  fs.writeFileSync(path.join(root, "gates.yaml"), FIXTURE_MANIFEST);
  for (const [relative, content] of Object.entries(files)) {
    const absolute = path.join(root, relative);
    fs.mkdirSync(path.dirname(absolute), { recursive: true });
    fs.writeFileSync(absolute, content);
  }
  return root;
}

/** Run one gate script against a fixture root; returns {status, output}. */
function runGate({ script, root, nodeArguments = [], scriptArguments = [] }) {
  const run = spawnSync(
    process.execPath,
    [...nodeArguments, path.join(GATES_DIRECTORY, script), ...scriptArguments, "--root", root],
    { encoding: "utf8", maxBuffer: MAX_OUTPUT_BUFFER_BYTES },
  );
  return { status: run.status, output: `${run.stdout}${run.stderr}` };
}

const SIGN_DOMAIN = `export function sign(x: number): number {
  if (x > 0) {
    return 1;
  }
  if (x < 0) {
    return -1;
  }
  return 0;
}
`;

const CLASSIFY_DOMAIN = `export function classify(a: number, b: number): number {
  if (a > 0 && b > 0) {
    return 1;
  }
  if (a === b) {
    return 2;
  }
  return 0;
}
`;

test("the manifest reader parses the real gates.yaml and returns the kernel gates", () => {
  for (const gateId of [
    "node-kernel-coverage-floor",
    "node-kernel-mutation-threshold",
    "node-kernel-benchmarks",
  ]) {
    const gate = readGate({ root: REPOSITORY_ROOT, gateId });
    assert.equal(gate.enabled, true, `${gateId} must be enabled`);
  }
  const coverage = readGate({ root: REPOSITORY_ROOT, gateId: "node-kernel-coverage-floor" });
  assert.equal(coverage.parameters.floor, 0.85);
  assert.deepEqual(
    coverage.parameters.areas.map((area) => [area.name, area.glob]),
    [
      ["domain", "src/domain/**/*.ts"],
      ["application", "src/application/**/*.ts"],
    ],
  );
  const mutation = readGate({ root: REPOSITORY_ROOT, gateId: "node-kernel-mutation-threshold" });
  assert.equal(mutation.parameters.threshold, 0.8);
});

test("coverage gate passes a fully covered kernel fixture at 100%", () => {
  const root = makeFixture({
    "src/domain/sign.ts": SIGN_DOMAIN,
    "harnesses/domain/sign.test.ts": `import { test } from "node:test";
import assert from "node:assert/strict";
import { sign } from "../../src/domain/sign.ts";
test("sign", () => {
  assert.equal(sign(1), 1);
  assert.equal(sign(-1), -1);
  assert.equal(sign(0), 0);
});
`,
  });
  const result = runGate({ script: "kernel_coverage.mjs", root });
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /area "domain" coverage 100\.0% - floor 85% - PASS/);
});

test("coverage gate fails a kernel fixture below the floor - threshold not weakened", () => {
  const root = makeFixture({
    "src/domain/sign.ts": SIGN_DOMAIN,
    "harnesses/domain/sign.test.ts": `import { test } from "node:test";
import assert from "node:assert/strict";
import { sign } from "../../src/domain/sign.ts";
test("sign positive only", () => {
  assert.equal(sign(1), 1);
});
`,
  });
  const result = runGate({ script: "kernel_coverage.mjs", root });
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /area "domain" coverage \d+\.\d% - floor 85% - FAIL/);
});

test("coverage gate passes with an explicit notice when an area has no files yet", () => {
  const root = makeFixture({
    "harnesses/domain/noop.test.ts": `import { test } from "node:test";
test("noop", () => {});
`,
  });
  const result = runGate({ script: "kernel_coverage.mjs", root });
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /area "domain" - 0 files matched/);
});

test("coverage gate fails closed when the harness suite itself is red", () => {
  const root = makeFixture({
    "src/domain/sign.ts": SIGN_DOMAIN,
    "harnesses/domain/sign.test.ts": `import { test } from "node:test";
import assert from "node:assert/strict";
import { sign } from "../../src/domain/sign.ts";
test("broken", () => {
  assert.equal(sign(1), 2);
});
`,
  });
  const result = runGate({ script: "kernel_coverage.mjs", root });
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /harness suite is red/);
});

test("mutation gate passes when the harness kills every mutant (score 1.0)", () => {
  const root = makeFixture({
    "src/domain/classify.ts": CLASSIFY_DOMAIN,
    "harnesses/domain/classify.test.ts": `import { test } from "node:test";
import assert from "node:assert/strict";
import { classify } from "../../src/domain/classify.ts";
test("classify", () => {
  assert.equal(classify(1, 1), 1);
  assert.equal(classify(-1, 1), 0);
  assert.equal(classify(-1, -1), 2);
});
`,
  });
  const report = path.join(root, "report.json");
  const result = runGate({ script: "kernel_mutate.mjs", root, scriptArguments: ["--report", report] });
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /4\/4 mutants killed - score 100\.0% - threshold 80% - PASS/);
  const parsed = JSON.parse(fs.readFileSync(report, "utf8"));
  assert.equal(parsed.score, 1);
  assert.equal(parsed.passed, true);
});

test("mutation gate fails when mutants survive below the threshold", () => {
  const root = makeFixture({
    "src/domain/classify.ts": CLASSIFY_DOMAIN,
    "harnesses/domain/classify.test.ts": `import { test } from "node:test";
import assert from "node:assert/strict";
import { classify } from "../../src/domain/classify.ts";
test("classify happy path only", () => {
  assert.equal(classify(1, 1), 1);
});
`,
  });
  const result = runGate({ script: "kernel_mutate.mjs", root });
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /2\/4 mutants killed - score 50\.0% - threshold 80% - FAIL/);
  assert.match(result.output, /survived src\/domain\/classify\.ts/);
});

test("the mutation scanner ignores operators inside strings and comments", () => {
  const source = [
    "// a === b in a comment",
    'const text = "x !== y";',
    "const other = `z >= w`;",
    "if (a === b) {",
    "  return a && b;",
    "}",
  ].join("\n");
  const occurrences = findMutableOperators(source);
  assert.deepEqual(
    occurrences.map((occurrence) => occurrence.from),
    ["===", "&&"],
  );
});

test("benchmark gate runs under node --expose-gc and refuses without it", () => {
  const root = makeFixture({
    "src/domain/pure.ts": "export function double(x: number): number {\n  return x * 2;\n}\n",
  });
  const withGc = runGate({
    script: "kernel_bench.mjs",
    root,
    nodeArguments: ["--expose-gc"],
  });
  assert.equal(withGc.status, 0, withGc.output);
  assert.match(withGc.output, /BENCH src\/domain\/pure\.ts double \d+ ops\/sec/);
  const withoutGc = runGate({ script: "kernel_bench.mjs", root });
  assert.equal(withoutGc.status, 1, withoutGc.output);
  assert.match(withoutGc.output, /--expose-gc/);
});

test("the manifest reader fails closed on malformed flow lists", () => {
  assert.throws(() => parseManifest("gates:\n  - id: [a, b\n"), /unbalanced flow list/);
  assert.throws(() => parseManifest('gates: ["a,b"]\n'), /unterminated quoted flow-list item/);
  assert.throws(() => parseManifest("gates: [[a]]\n"), /nested flow lists/);
  assert.deepEqual(parseManifest("gates: [a, \"b\"]\n"), { gates: ["a", "b"] });
});

test("lineStats is deterministic under duplicate and reordered ranges", () => {
  const source = "a\nb\nc\n";
  const ranges = [
    { startOffset: 0, endOffset: 3, count: 0 },
    { startOffset: 0, endOffset: 3, count: 2 },
  ];
  const forward = lineStats({ source, ranges });
  const reversed = lineStats({ source, ranges: [...ranges].reverse() });
  assert.deepEqual(forward, reversed);
  // On a size tie the highest count wins: both intersecting lines are covered.
  assert.deepEqual(forward, { covered: 2, coverable: 2 });
});

test("mergeLineStats unions coverage across child processes instead of summing counts", () => {
  // One line of code. Child A executed it (parent range count 1, no
  // zero-count sub-range); child B did not (it reports a zero-count
  // sub-range). Summing counts would leave the sub-range at 0 and
  // misreport the line as uncovered; the union reports it covered.
  const source = "x\n";
  const childA = [{ startOffset: 0, endOffset: 2, count: 1 }];
  const childB = [
    { startOffset: 0, endOffset: 2, count: 0 },
    { startOffset: 0, endOffset: 1, count: 0 },
  ];
  assert.deepEqual(mergeLineStats({ source, rangeSets: [childA, childB] }), {
    covered: 1,
    coverable: 1,
  });
  assert.deepEqual(mergeLineStats({ source, rangeSets: [childB] }), {
    covered: 0,
    coverable: 1,
  });
});

test("coverage gate aggregates V8 ranges across harness child processes", () => {
  const root = makeFixture({
    "src/domain/sign.ts": SIGN_DOMAIN,
    "harnesses/domain/sign-positive.test.ts": `import { test } from "node:test";
import assert from "node:assert/strict";
import { sign } from "../../src/domain/sign.ts";
test("sign positive", () => {
  assert.equal(sign(1), 1);
});
`,
    "harnesses/domain/sign-rest.test.ts": `import { test } from "node:test";
import assert from "node:assert/strict";
import { sign } from "../../src/domain/sign.ts";
test("sign negative and zero", () => {
  assert.equal(sign(-1), -1);
  assert.equal(sign(0), 0);
});
`,
  });
  const result = runGate({ script: "kernel_coverage.mjs", root });
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /area "domain" coverage 100\.0% - floor 85% - PASS/);
});

test("the mutation scanner never mutates the arrow of an arrow function", () => {
  const occurrences = findMutableOperators("const positive = (x: number) => x > 0;\n");
  assert.deepEqual(
    occurrences.map((occurrence) => occurrence.from),
    [">"],
  );
});
