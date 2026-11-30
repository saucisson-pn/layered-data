import assert from "node:assert/strict";
import { test } from "node:test";
import {
  EMPTY_JOURNAL,
  closure,
  formatAddress,
  invalidate,
  isSubtree,
  journalKey,
  makeSpace,
  memoizedClosure,
  parseAddress,
  readLayer,
  readSpace,
  reRoot,
  resolveAnchor,
  type Address,
  type Layer,
  type Space,
} from "../../src/domain/space.ts";

/** Parse an address through the kernel boundary; test fixtures never mint a raw Address. */
function mustParseAddress(value: string): Address {
  const parsed = parseAddress(value);
  assert.ok(parsed.ok, `test fixture must parse ${JSON.stringify(value)}`);
  return parsed.value;
}

function mustSpace(args: { layers: readonly Layer[] }): Space {
  const space = makeSpace({ layers: args.layers });
  assert.ok(space.ok, "test fixture must build a space");
  return space.value;
}

void test("addresses parse and format round-trip, root included", () => {
  const parsed = parseAddress("a.b.c");
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.value, ["a", "b", "c"]);
  assert.equal(formatAddress(parsed.value), "a.b.c");
  const root = parseAddress("");
  assert.ok(root.ok);
  assert.deepEqual(root.value, []);
  assert.equal(formatAddress(root.value), "");
});

void test("invalid addresses are typed errors, not silent parses", () => {
  for (const value of ["a..b", ".a", "a.", ".."]) {
    const parsed = parseAddress(value);
    assert.equal(parsed.ok, false, `expected ${value} to be rejected`);
    if (!parsed.ok) assert.equal(parsed.error.kind, "invalid-address");
  }
});

void test("a space needs at least one layer", () => {
  const empty = makeSpace({ layers: [] });
  assert.equal(empty.ok, false);
  if (!empty.ok) assert.equal(empty.error.kind, "empty-space");
});

void test("readLayer walks a value tree and reports misses", () => {
  const layer: Layer = { a: { b: { c: 42 } }, leaf: "x" };
  assert.equal(readLayer({ layer, address: mustParseAddress("a.b.c") }), 42);
  assert.deepEqual(readLayer({ layer, address: mustParseAddress("a.b") }), { c: 42 });
  assert.equal(readLayer({ layer, address: mustParseAddress("a.nope") }), undefined);
  assert.equal(readLayer({ layer, address: mustParseAddress("leaf.deeper") }), undefined);
});

void test("readSpace is first-wins: own layer beats deeper layers, with statuses", () => {
  const space = mustSpace({
    layers: [
      { shared: "own", ownOnly: 1 },
      { shared: "deep", deepOnly: 2 },
      { shared: "deepest", deepestOnly: 3 },
    ],
  });
  const shared = readSpace({ space, address: mustParseAddress("shared") });
  assert.deepEqual(shared, { status: "own", value: "own" });
  const deepOnly = readSpace({ space, address: mustParseAddress("deepOnly") });
  assert.deepEqual(deepOnly, { status: "inherited", value: 2 });
  const deepestOnly = readSpace({ space, address: mustParseAddress("deepestOnly") });
  assert.deepEqual(deepestOnly, { status: "inherited", value: 3 });
  assert.deepEqual(readSpace({ space, address: mustParseAddress("missing") }), { status: "absent" });
});

void test("closure merges layers first-wins, own node first, deduplicated", () => {
  const space = mustSpace({
    layers: [
      { a: { x: 1, y: 2 }, top: "own" },
      { a: { y: 20, z: 30 }, top: "deep", extra: true },
    ],
  });
  const closed = closure({ space });
  assert.deepEqual(closed, { a: { x: 1, y: 2, z: 30 }, top: "own", extra: true });
  const again = closure({ space });
  assert.deepEqual(again, closed);
});

void test("closure lets a leaf shadow a deeper subtree at the same address", () => {
  const space = mustSpace({ layers: [{ a: "leaf" }, { a: { nested: 1 } }] });
  assert.deepEqual(closure({ space }), { a: "leaf" });
});

void test("re-rooting makes the subtree at the address the new root closure", () => {
  const space = mustSpace({
    layers: [
      { a: { x: 1, y: 2 }, other: true },
      { a: { z: 3 } },
    ],
  });
  const reRooted = reRoot({ space, address: mustParseAddress("a") });
  assert.ok(reRooted.ok);
  assert.deepEqual(closure({ space: reRooted.value }), { x: 1, y: 2, z: 3 });
  assert.deepEqual(closure({ space }), { a: { x: 1, y: 2, z: 3 }, other: true });
});

void test("re-rooting at a leaf or absent address is a typed error", () => {
  const space = mustSpace({ layers: [{ a: "leaf", b: { c: 1 } }] });
  const atLeaf = reRoot({ space, address: mustParseAddress("a") });
  assert.equal(atLeaf.ok, false);
  if (!atLeaf.ok) assert.equal(atLeaf.error.kind, "not-a-subtree");
  const atAbsent = reRoot({ space, address: mustParseAddress("nope") });
  assert.equal(atAbsent.ok, false);
  if (!atAbsent.ok) assert.equal(atAbsent.error.kind, "not-a-subtree");
});

void test("anchors resolve a pinned name to its address and read", () => {
  const space = mustSpace({ layers: [{ config: { port: 8080 } }] });
  const anchors = { server: mustParseAddress("config.port") };
  const resolved = resolveAnchor({ space, anchors, name: "server" });
  assert.ok(resolved.ok);
  assert.deepEqual(resolved.value.address, ["config", "port"]);
  assert.deepEqual(resolved.value.read, { status: "own", value: 8080 });
  const unknown = resolveAnchor({ space, anchors, name: "nope" });
  assert.equal(unknown.ok, false);
  if (!unknown.ok) assert.equal(unknown.error.kind, "unknown-anchor");
});

void test("the memo journal serves the identical frozen closure for an unchanged stack", () => {
  const space = mustSpace({ layers: [{ a: { b: 1 } }] });
  const first = memoizedClosure({ journal: EMPTY_JOURNAL, space });
  const second = memoizedClosure({ journal: first.journal, space });
  assert.equal(second.closure, first.closure);
  assert.equal(second.journal, first.journal);
  assert.equal(first.journal.entries.size, 1);
});

void test("a changed layer stack is a different journal key and recomputes", () => {
  const before = mustSpace({ layers: [{ a: 1 }] });
  const after = mustSpace({ layers: [{ a: 2 }] });
  assert.notEqual(journalKey({ layers: before.layers }), journalKey({ layers: after.layers }));
  const first = memoizedClosure({ journal: EMPTY_JOURNAL, space: before });
  const second = memoizedClosure({ journal: first.journal, space: after });
  assert.notEqual(second.closure, first.closure);
  assert.deepEqual(second.closure, { a: 2 });
  assert.equal(second.journal.entries.size, 2);
});

void test("invalidation drops exactly the entry of the given stack", () => {
  const space = mustSpace({ layers: [{ a: 1 }] });
  const other = mustSpace({ layers: [{ b: 2 }] });
  let journal = memoizedClosure({ journal: EMPTY_JOURNAL, space }).journal;
  journal = memoizedClosure({ journal, space: other }).journal;
  assert.equal(journal.entries.size, 2);
  const afterInvalidate = invalidate({ journal, space });
  assert.equal(afterInvalidate.entries.size, 1);
  assert.equal(journal.entries.size, 2, "invalidate returns a new journal, never mutates");
  const recomputed = memoizedClosure({ journal: afterInvalidate, space });
  assert.deepEqual(recomputed.closure, { a: 1 });
  assert.equal(recomputed.journal.entries.size, 2);
});

void test("observed results are deeply frozen: closure, nested nodes, and space layers", () => {
  const layer: Layer = { a: { b: [1, { c: 2 }] } };
  const space = mustSpace({ layers: [layer, { d: 3 }] });
  const closed = closure({ space });
  assert.ok(Object.isFrozen(closed));
  assert.ok(isSubtree(closed.a) && Object.isFrozen(closed.a));
  const arrayNode = closed.a.b;
  assert.ok(Array.isArray(arrayNode) && Object.isFrozen(arrayNode));
  assert.throws(() => {
    (closed as { a: unknown }).a = "mutated";
  }, TypeError);
  assert.throws(() => {
    (layer as { a: unknown }).a = "mutated";
  }, TypeError);
  assert.deepEqual(readSpace({ space, address: mustParseAddress("a") }), { status: "own", value: { b: [1, { c: 2 }] } });
});

void test("reads are call-order independent", () => {
  const space = mustSpace({ layers: [{ a: 1, b: 2 }, { b: 20, c: 30 }] });
  const forward = [
    readSpace({ space, address: mustParseAddress("a") }),
    readSpace({ space, address: mustParseAddress("b") }),
    readSpace({ space, address: mustParseAddress("c") }),
  ];
  const backward = [
    readSpace({ space, address: mustParseAddress("c") }),
    readSpace({ space, address: mustParseAddress("b") }),
    readSpace({ space, address: mustParseAddress("a") }),
  ].reverse();
  assert.deepEqual(forward, backward);
  assert.deepEqual(readSpace({ space, address: mustParseAddress("b") }), { status: "own", value: 2 });
});
