import assert from "node:assert/strict";
import { test } from "node:test";
import { isJsonValue } from "../../src/domain/json.ts";

void test("accepts every JSON shape", () => {
  const values: unknown[] = [
    null,
    true,
    3.14,
    "text",
    [1, "two", null],
    { nested: { list: [false] } },
  ];
  for (const value of values) {
    assert.equal(isJsonValue(value), true, JSON.stringify(value));
  }
});

void test("rejects non-JSON values", () => {
  const values: unknown[] = [
    undefined,
    NaN,
    Infinity,
    () => 1,
    Symbol("s"),
    { bad: undefined },
    [NaN],
    new Date(),
  ];
  for (const value of values) {
    assert.equal(isJsonValue(value), false, String(value));
  }
});
