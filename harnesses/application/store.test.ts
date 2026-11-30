import assert from "node:assert/strict";
import { test } from "node:test";
import { isOk } from "../../src/domain/result.ts";
import {
  parseStoreKey,
  parseStoreNamespace,
} from "../../src/application/store.ts";

void test("parseStoreNamespace accepts kebab-case names and rejects the rest", () => {
  const accepted = parseStoreNamespace("review-verdicts");
  assert.equal(isOk(accepted), true);
  if (isOk(accepted)) {
    assert.equal(accepted.value, "review-verdicts");
  }
  for (const rejected of ["", "Review", "-leading", "with space", "a".repeat(65)]) {
    const result = parseStoreNamespace(rejected);
    assert.equal(isOk(result), false, rejected);
    if (!isOk(result)) {
      assert.equal(result.error.kind, "invalid-namespace");
    }
  }
});

void test("parseStoreKey accepts non-empty bounded keys and rejects the rest", () => {
  const accepted = parseStoreKey("verdict:pr-42");
  assert.equal(isOk(accepted), true);
  for (const rejected of ["", "k".repeat(257)]) {
    const result = parseStoreKey(rejected);
    assert.equal(isOk(result), false, rejected);
    if (!isOk(result)) {
      assert.equal(result.error.kind, "invalid-key");
    }
  }
});
