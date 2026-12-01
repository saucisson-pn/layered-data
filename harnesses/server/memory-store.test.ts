import assert from "node:assert/strict";
import { test } from "node:test";
import { isOk } from "../../src/domain/result.ts";
import { parseStoreKey, parseStoreNamespace } from "../../src/application/store.ts";
import { MemoryStore } from "../../server/store/memory.ts";

void test("MemoryStore writes, reads, lists and removes records with revisions", () => {
  const store = new MemoryStore();
  const namespace = parseStoreNamespace("review-verdicts");
  const key = parseStoreKey("pr-42");
  assert.ok(isOk(namespace) && isOk(key));
  if (!isOk(namespace) || !isOk(key)) return;

  const missing = store.read({ namespace: namespace.value, key: key.value });
  assert.ok(isOk(missing) && missing.value === null);

  const written = store.write({
    namespace: namespace.value,
    key: key.value,
    value: { verdict: "approved" },
  });
  assert.ok(isOk(written));
  if (isOk(written)) assert.equal(written.value.revision, 1);

  const readBack = store.read({ namespace: namespace.value, key: key.value });
  assert.ok(isOk(readBack));
  if (isOk(readBack)) {
    const record = readBack.value;
    assert.ok(record !== null);
    assert.equal(record.revision, 1);
    assert.deepEqual(record.value, { verdict: "approved" });
  }

  const rewritten = store.write({
    namespace: namespace.value,
    key: key.value,
    value: { verdict: "rejected" },
  });
  assert.ok(isOk(rewritten));
  if (isOk(rewritten)) assert.equal(rewritten.value.revision, 2);

  const listed = store.list({ namespace: namespace.value });
  assert.ok(isOk(listed));
  if (isOk(listed)) assert.equal(listed.value.length, 1);

  const removed = store.remove({ namespace: namespace.value, key: key.value });
  assert.ok(isOk(removed));
  if (isOk(removed)) assert.ok(removed.value);

  const afterRemove = store.read({ namespace: namespace.value, key: key.value });
  assert.ok(isOk(afterRemove));
  if (isOk(afterRemove)) assert.equal(afterRemove.value, null);

  const removedAgain = store.remove({ namespace: namespace.value, key: key.value });
  assert.ok(isOk(removedAgain));
  if (isOk(removedAgain)) assert.equal(removedAgain.value, false);
});

void test("MemoryStore lists an empty array for an unknown namespace", () => {
  const store = new MemoryStore();
  const namespace = parseStoreNamespace("unknown");
  assert.ok(isOk(namespace));
  if (!isOk(namespace)) return;
  const listed = store.list({ namespace: namespace.value });
  assert.ok(isOk(listed));
  if (isOk(listed)) assert.deepEqual(listed.value, []);
});
