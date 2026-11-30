import assert from "node:assert/strict";
import { test } from "node:test";
import { err, isOk, ok } from "../../src/domain/result.ts";

void test("ok wraps a value and isOk narrows to it", () => {
  const result = ok(42);
  assert.equal(isOk(result), true);
  if (isOk(result)) {
    assert.equal(result.value, 42);
  } else {
    assert.fail("isOk must narrow the success variant");
  }
});

void test("err wraps a typed error and isOk rejects it", () => {
  const result = err({ kind: "invalid-key" as const, value: "x" });
  assert.equal(isOk(result), false);
  if (!isOk(result)) {
    assert.equal(result.error.kind, "invalid-key");
  } else {
    assert.fail("isOk must reject the failure variant");
  }
});
