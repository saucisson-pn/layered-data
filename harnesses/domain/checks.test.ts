import assert from "node:assert/strict";
import { test } from "node:test";
import {
  checkExpectation,
  checkValuesEqual,
  defineCheck,
  EMPTY_REGISTRY,
  lintSeams,
  parseCheckName,
  poseAlgorithm,
  poseContract,
  validate,
  type Algorithm,
  type CheckRegistry,
  type Contract,
} from "../../src/domain/checks.ts";

const POSITIVE_MARK: Contract = { name: "mark", spec: "mark is a non-negative number" };
const ALWAYS_TRUE: Algorithm = { name: "always-true", run: () => true };
const NUMBER_VALUE: Algorithm = {
  name: "is-number",
  run: (value) => typeof value === "number",
};

test("parseCheckName mints a branded name for a plain non-blank string", () => {
  const parsed = parseCheckName("mark-positive");
  assert.deepEqual(parsed, { ok: true, value: "mark-positive" });
});

test("parseCheckName rejects empty and whitespace-padded names", () => {
  for (const value of ["", "   ", " padded"]) {
    const parsed = parseCheckName(value);
    assert.equal(parsed.ok, false);
    if (!parsed.ok) {
      assert.equal(parsed.error.kind, "invalid-check-name");
      assert.equal(parsed.error.value, value);
    }
  }
});

test("defineCheck poses the check: definition and use coupled in the registry", () => {
  const defined = defineCheck({
    registry: EMPTY_REGISTRY,
    name: "mark-positive",
    contract: POSITIVE_MARK,
    algorithm: ALWAYS_TRUE,
  });
  assert.equal(defined.ok, true);
  if (!defined.ok) return;
  const posed = defined.value.registry["mark-positive"];
  assert.equal(posed?.kind, "check");
  if (posed?.kind !== "check") return;
  assert.equal(posed.check.name, "mark-positive");
  assert.equal(posed.check.contract, POSITIVE_MARK);
  assert.equal(posed.check.algorithm, ALWAYS_TRUE);
  // Posing is persistent: the empty registry is unchanged.
  assert.deepEqual(EMPTY_REGISTRY, {});
});

test("defineCheck rejects a duplicate name with duplicate-check", () => {
  const first = defineCheck({
    registry: EMPTY_REGISTRY,
    name: "mark-positive",
    contract: POSITIVE_MARK,
    algorithm: ALWAYS_TRUE,
  });
  assert.equal(first.ok, true);
  if (!first.ok) return;
  const second = defineCheck({
    registry: first.value.registry,
    name: "mark-positive",
    contract: POSITIVE_MARK,
    algorithm: ALWAYS_TRUE,
  });
  assert.equal(second.ok, false);
  if (second.ok) return;
  assert.equal(second.error.kind, "duplicate-check");
});

test("lintSeams flags a posed contract without algorithm", () => {
  const posed = poseContract({
    registry: EMPTY_REGISTRY,
    name: "mark-positive",
    contract: POSITIVE_MARK,
  });
  assert.equal(posed.ok, true);
  if (!posed.ok) return;
  assert.deepEqual(lintSeams({ registry: posed.value.registry }), [
    { kind: "contract-without-algorithm", name: "mark-positive" },
  ]);
});

test("lintSeams flags a posed algorithm without contract", () => {
  const posed = poseAlgorithm({
    registry: EMPTY_REGISTRY,
    name: "always-true",
    algorithm: ALWAYS_TRUE,
  });
  assert.equal(posed.ok, true);
  if (!posed.ok) return;
  assert.deepEqual(lintSeams({ registry: posed.value.registry }), [
    { kind: "algorithm-without-contract", name: "always-true" },
  ]);
});

test("lintSeams flags a bound check whose contract is unreadable", () => {
  const defined = defineCheck({
    registry: EMPTY_REGISTRY,
    name: "mark-positive",
    contract: { name: "mark", spec: "   " },
    algorithm: ALWAYS_TRUE,
  });
  assert.equal(defined.ok, true);
  if (!defined.ok) return;
  assert.deepEqual(lintSeams({ registry: defined.value.registry }), [
    { kind: "contract-unreadable", name: "mark-positive" },
  ]);
});

test("lintSeams reports nothing over a clean registry", () => {
  const defined = defineCheck({
    registry: EMPTY_REGISTRY,
    name: "mark-positive",
    contract: POSITIVE_MARK,
    algorithm: ALWAYS_TRUE,
  });
  assert.equal(defined.ok, true);
  if (!defined.ok) return;
  assert.deepEqual(lintSeams({ registry: defined.value.registry }), []);
});

test("validate returns one pass/fail verdict per posed check", () => {
  let registry: CheckRegistry = EMPTY_REGISTRY;
  for (const [name, algorithm] of [
    ["always-true", ALWAYS_TRUE],
    ["is-number", NUMBER_VALUE],
  ] as const) {
    const defined = defineCheck({
      registry,
      name,
      contract: POSITIVE_MARK,
      algorithm,
    });
    assert.equal(defined.ok, true);
    if (defined.ok) registry = defined.value.registry;
  }
  assert.deepEqual(validate({ registry, value: 42 }), [
    { check: "always-true", status: "pass" },
    { check: "is-number", status: "pass" },
  ]);
  assert.deepEqual(validate({ registry, value: "forty-two" }), [
    { check: "always-true", status: "pass" },
    { check: "is-number", status: "fail" },
  ]);
});

test("checkValuesEqual compares arrays and objects by content", () => {
  assert.equal(
    checkValuesEqual(
      { mark: 1, tags: ["a", "b"], nested: { ok: true } },
      { mark: 1, tags: ["a", "b"], nested: { ok: true } },
    ),
    true,
  );
  assert.equal(checkValuesEqual({ mark: 1 }, { mark: 2 }), false);
  assert.equal(checkValuesEqual([1, 2], [1, 2, 3]), false);
  assert.equal(checkValuesEqual([1, null], [1, 0]), false);
  assert.equal(checkValuesEqual("x", "x"), true);
  assert.equal(checkValuesEqual(null, null), true);
  assert.equal(checkValuesEqual(0, null), false);
});

test("expect ... = ... passes on an equal value", () => {
  const outcome = checkExpectation({
    expectation: { kind: "equal", expected: { mark: 1, tags: ["a"] } },
    actual: { mark: 1, tags: ["a"] },
  });
  assert.deepEqual(outcome, { ok: true, value: null });
});

test("expect ... = ... violated returns expectation-violated with the actual value", () => {
  const outcome = checkExpectation({
    expectation: { kind: "equal", expected: 2 },
    actual: 1,
  });
  assert.equal(outcome.ok, false);
  if (outcome.ok) return;
  assert.equal(outcome.error.kind, "expectation-violated");
  if (outcome.error.kind !== "expectation-violated") return;
  assert.deepEqual(outcome.error.expectation, { kind: "equal", expected: 2 });
  assert.equal(outcome.error.actual, 1);
});

test("expect ... absent passes on an absent value and fails on a present one", () => {
  assert.deepEqual(
    checkExpectation({ expectation: { kind: "absent" }, actual: undefined }),
    { ok: true, value: null },
  );
  const violated = checkExpectation({
    expectation: { kind: "absent" },
    actual: "present",
  });
  assert.equal(violated.ok, false);
  if (violated.ok) return;
  assert.equal(violated.error.kind, "expectation-violated");
  if (violated.error.kind !== "expectation-violated") return;
  assert.equal(violated.error.actual, "present");
});

test("expect ... = ... over an absent value is expectation-violated", () => {
  const outcome = checkExpectation({
    expectation: { kind: "equal", expected: 1 },
    actual: undefined,
  });
  assert.equal(outcome.ok, false);
  if (outcome.ok) return;
  assert.equal(outcome.error.kind, "expectation-violated");
});
