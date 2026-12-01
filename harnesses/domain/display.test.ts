import assert from "node:assert/strict";
import { test } from "node:test";
import {
  closedSetGuard,
  comparisonGuard,
  guardHolds,
  parseFieldName,
  presenceGuard,
  resolveDisplay,
  type DisplayData,
  type DisplayGuard,
  type DisplayResult,
  type DisplaySpec,
  type Glyph,
} from "../../src/domain/display.ts";

const TEXT_GLYPH: Glyph = { kind: "text", text: "hello" };
const ICON_GLYPH: Glyph = { kind: "icon", name: "star" };
const BADGE_GLYPH: Glyph = { kind: "badge", label: "new", tone: "info" };
const DEFAULT_GLYPHS: readonly Glyph[] = [{ kind: "text", text: "default" }];

/** Unwrap a guard result that must be ok, for spec fixtures. */
function unwrapGuard(result: DisplayResult<DisplayGuard>): DisplayGuard {
  assert.equal(result.ok, true);
  if (!result.ok) throw new Error("unexpected guard error");
  return result.value;
}

/** All permutations of a list, in lexicographic-by-swap order. */
function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [items.slice()];
  const result: T[][] = [];
  for (let index = 0; index < items.length; index++) {
    const rest = items.slice(0, index).concat(items.slice(index + 1));
    for (const tail of permutations(rest)) result.push([items[index], ...tail]);
  }
  return result;
}

test("parseFieldName mints a branded name for a plain non-blank string", () => {
  const parsed = parseFieldName("mark");
  assert.deepEqual(parsed, { ok: true, value: "mark" });
});

test("parseFieldName rejects empty and whitespace-padded names", () => {
  for (const value of ["", "   ", " padded", "padded "]) {
    const parsed = parseFieldName(value);
    assert.equal(parsed.ok, false);
    if (!parsed.ok) {
      assert.equal(parsed.error.kind, "invalid-field-name");
      assert.equal(parsed.error.value, value);
    }
  }
});

test("presence guard (when mark) holds on any present value, fails when absent", () => {
  const guard = unwrapGuard(presenceGuard({ field: "mark" }));
  for (const data of [{ mark: 0 }, { mark: false }, { mark: null }, { mark: "x" }]) {
    assert.equal(guardHolds({ guard, data }), true);
  }
  assert.equal(guardHolds({ guard, data: {} }), false);
  assert.equal(guardHolds({ guard, data: { other: 1 } }), false);
});

test("presence guard rejects an invalid field name", () => {
  const posed = presenceGuard({ field: "  " });
  assert.equal(posed.ok, false);
  if (posed.ok) return;
  assert.equal(posed.error.kind, "invalid-field-name");
});

test("closed-set guard (when mark in {1, 2}) holds exactly on the set members", () => {
  const guard = unwrapGuard(closedSetGuard({ field: "mark", values: [1, 2] }));
  assert.deepEqual(guard, { kind: "closed-set", field: "mark", values: [1, 2] });
  assert.equal(guardHolds({ guard, data: { mark: 1 } }), true);
  assert.equal(guardHolds({ guard, data: { mark: 2 } }), true);
  assert.equal(guardHolds({ guard, data: { mark: 3 } }), false);
  // Strict membership: the string "1" is not the number 1.
  assert.equal(guardHolds({ guard, data: { mark: "1" } }), false);
  assert.equal(guardHolds({ guard, data: {} }), false);
});

test("closed-set guard rejects an empty set with empty-closed-set", () => {
  const posed = closedSetGuard({ field: "mark", values: [] });
  assert.equal(posed.ok, false);
  if (posed.ok) return;
  assert.equal(posed.error.kind, "empty-closed-set");
  if (posed.error.kind !== "empty-closed-set") return;
  assert.equal(posed.error.field, "mark");
});

test("comparison guard (when (mark > 0)) holds on numbers greater than the reference only", () => {
  const guard = unwrapGuard(comparisonGuard({ field: "mark", operator: ">", value: 0 }));
  assert.equal(guardHolds({ guard, data: { mark: 5 } }), true);
  assert.equal(guardHolds({ guard, data: { mark: 0 } }), false);
  assert.equal(guardHolds({ guard, data: { mark: -1 } }), false);
  // A type mismatch never holds an ordering comparison.
  assert.equal(guardHolds({ guard, data: { mark: "5" } }), false);
  assert.equal(guardHolds({ guard, data: { mark: true } }), false);
  assert.equal(guardHolds({ guard, data: {} }), false);
});

test("comparison guard applies every operator of the closed set", () => {
  const cases: ReadonlyArray<{
    operator: Parameters<typeof comparisonGuard>[0]["operator"];
    value: Parameters<typeof comparisonGuard>[0]["value"];
    data: DisplayData;
    holds: boolean;
  }> = [
    { operator: "=", value: 1, data: { mark: 1 }, holds: true },
    { operator: "=", value: 1, data: { mark: "1" }, holds: false },
    { operator: "!=", value: 1, data: { mark: "1" }, holds: true },
    { operator: "!=", value: 1, data: { mark: 1 }, holds: false },
    { operator: "<", value: 2, data: { mark: 1 }, holds: true },
    { operator: "<=", value: 1, data: { mark: 1 }, holds: true },
    { operator: ">=", value: 1, data: { mark: 1 }, holds: true },
    { operator: ">", value: "a", data: { mark: "b" }, holds: true },
    { operator: "<", value: "b", data: { mark: "a" }, holds: true },
    { operator: ">", value: 0, data: { mark: null }, holds: false },
    { operator: ">", value: 0, data: {}, holds: false },
  ];
  for (const testCase of cases) {
    const guard = unwrapGuard(
      comparisonGuard({ field: "mark", operator: testCase.operator, value: testCase.value }),
    );
    assert.equal(
      guardHolds({ guard, data: testCase.data }),
      testCase.holds,
      `${testCase.operator} ${JSON.stringify(testCase.value)} over ${JSON.stringify(testCase.data)}`,
    );
  }
});

test("resolveDisplay returns the first winning guard's entry when several guards hold", () => {
  const first = unwrapGuard(comparisonGuard({ field: "mark", operator: ">", value: 0 }));
  const second = unwrapGuard(presenceGuard({ field: "mark" }));
  const spec: DisplaySpec = {
    entries: [
      { guard: first, glyphs: [TEXT_GLYPH] },
      { guard: second, glyphs: [ICON_GLYPH] },
    ],
    defaultGlyphs: DEFAULT_GLYPHS,
  };
  // Both guards hold on { mark: 1 }: the first entry wins.
  assert.deepEqual(resolveDisplay({ spec, data: { mark: 1 } }), [TEXT_GLYPH]);
});

test("resolveDisplay skips entries whose guard fails and falls back to the default", () => {
  const guard = unwrapGuard(comparisonGuard({ field: "mark", operator: ">", value: 0 }));
  const spec: DisplaySpec = {
    entries: [{ guard, glyphs: [TEXT_GLYPH] }],
    defaultGlyphs: DEFAULT_GLYPHS,
  };
  assert.deepEqual(resolveDisplay({ spec, data: { mark: -1 } }), DEFAULT_GLYPHS);
  assert.deepEqual(resolveDisplay({ spec, data: {} }), DEFAULT_GLYPHS);
  // A spec without entries always falls back to the default.
  assert.deepEqual(
    resolveDisplay({ spec: { entries: [], defaultGlyphs: DEFAULT_GLYPHS }, data: { mark: 9 } }),
    DEFAULT_GLYPHS,
  );
});

test("a winning entry renders its multi-glyph spec in order", () => {
  const guard = unwrapGuard(presenceGuard({ field: "mark" }));
  const spec: DisplaySpec = {
    entries: [{ guard, glyphs: [TEXT_GLYPH, ICON_GLYPH, BADGE_GLYPH] }],
    defaultGlyphs: DEFAULT_GLYPHS,
  };
  assert.deepEqual(resolveDisplay({ spec, data: { mark: 1 } }), [
    TEXT_GLYPH,
    ICON_GLYPH,
    BADGE_GLYPH,
  ]);
});

test("order invariance: permuting entries with pairwise-disjoint guards never changes the resolution", () => {
  const aboveTen = unwrapGuard(comparisonGuard({ field: "mark", operator: ">", value: 10 }));
  const inSet = unwrapGuard(closedSetGuard({ field: "mark", values: [1, 2] }));
  const isZero = unwrapGuard(comparisonGuard({ field: "mark", operator: "=", value: 0 }));
  const entries = [
    { guard: aboveTen, glyphs: [TEXT_GLYPH] },
    { guard: inSet, glyphs: [ICON_GLYPH] },
    { guard: isZero, glyphs: [BADGE_GLYPH] },
  ];
  const inputs: DisplayData[] = [
    {},
    { mark: 20 },
    { mark: 1 },
    { mark: 2 },
    { mark: 0 },
    { mark: 5 },
    { mark: -3 },
  ];
  const orderings = permutations(entries);
  assert.equal(orderings.length, 6);
  for (const data of inputs) {
    const baseline = resolveDisplay({
      spec: { entries, defaultGlyphs: DEFAULT_GLYPHS },
      data,
    });
    for (const ordering of orderings) {
      assert.deepEqual(
        resolveDisplay({ spec: { entries: ordering, defaultGlyphs: DEFAULT_GLYPHS }, data }),
        baseline,
        `input ${JSON.stringify(data)}`,
      );
    }
  }
  // The battery actually exercises every entry and the fallback.
  assert.deepEqual(resolveDisplay({ spec: { entries, defaultGlyphs: DEFAULT_GLYPHS }, data: { mark: 20 } }), [TEXT_GLYPH]);
  assert.deepEqual(resolveDisplay({ spec: { entries, defaultGlyphs: DEFAULT_GLYPHS }, data: { mark: 2 } }), [ICON_GLYPH]);
  assert.deepEqual(resolveDisplay({ spec: { entries, defaultGlyphs: DEFAULT_GLYPHS }, data: { mark: 0 } }), [BADGE_GLYPH]);
  assert.deepEqual(resolveDisplay({ spec: { entries, defaultGlyphs: DEFAULT_GLYPHS }, data: { mark: 5 } }), DEFAULT_GLYPHS);
});

test("guards never throw on an empty record, whatever their kind", () => {
  const guards = [
    unwrapGuard(presenceGuard({ field: "mark" })),
    unwrapGuard(comparisonGuard({ field: "mark", operator: ">=", value: 0 })),
    unwrapGuard(closedSetGuard({ field: "mark", values: [1, 2] })),
  ];
  for (const guard of guards) {
    assert.equal(guardHolds({ guard, data: {} }), false);
  }
});
