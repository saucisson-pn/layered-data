/**
 * Conditional display rules (issue 16): a display spec is an ordered
 * list of guarded entries - conditions on data, not just types - read
 * against a flat data record, resolved first-winning-guard with a
 * fallback to the spec's default glyphs. This module is the innermost
 * domain layer: pure computation over data, no I/O, no imports.
 */

/** A JSON-shaped primitive a guard can test. */
export type DisplayValue = string | number | boolean | null;

/** The data a display spec reads: a flat record of named values. */
export type DisplayData = Readonly<{ [field: string]: DisplayValue | undefined }>;

declare const FIELD_NAME_BRAND: unique symbol;

/**
 * A field name. Branded: only parseFieldName mints one, so an invalid
 * name cannot enter a guard without passing the parse boundary.
 */
export type FieldName = string & { readonly [FIELD_NAME_BRAND]: "FieldName" };

/** The comparison operators a guard can apply; a closed set. */
export type ComparisonOperator = ">" | "<" | ">=" | "<=" | "=" | "!=";

/** The tone of a badge glyph; a closed set. */
export type BadgeTone = "info" | "warning" | "danger";

/** A glyph: one rendered unit of a display spec, as a discriminated union. */
export type Glyph =
  | { kind: "text"; text: string }
  | { kind: "icon"; name: string }
  | { kind: "badge"; label: string; tone: BadgeTone };

/**
 * A guard: the condition on data that decides whether an entry
 * applies - `when mark` (presence), `when (mark > 0)` (comparison),
 * `when mark in {1, 2}` (closed set).
 */
export type DisplayGuard =
  | { kind: "presence"; field: FieldName }
  | {
      kind: "comparison";
      field: FieldName;
      operator: ComparisonOperator;
      value: DisplayValue;
    }
  | { kind: "closed-set"; field: FieldName; values: readonly DisplayValue[] };

/** A guarded display entry: when the guard holds, these glyphs render. */
export type DisplayEntry = Readonly<{ guard: DisplayGuard; glyphs: readonly Glyph[] }>;

/**
 * A display spec: ordered guarded entries plus the default glyphs
 * used when no guard holds. Multi-glyph: every entry and the default
 * carry a list of glyphs, rendered in order.
 */
export type DisplaySpec = Readonly<{
  entries: readonly DisplayEntry[];
  defaultGlyphs: readonly Glyph[];
}>;

/** Typed domain errors of the display rules; causes stay in the fields. */
export type DisplayError =
  | { kind: "invalid-field-name"; value: string }
  | { kind: "empty-closed-set"; field: FieldName };

/** Expected errors are values: a fallible display operation returns this. */
export type DisplayResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: DisplayError };

/** Parse a field name; the empty or whitespace-padded string is rejected. */
export function parseFieldName(value: string): DisplayResult<FieldName> {
  if (value.trim() === "" || value !== value.trim()) {
    return { ok: false, error: { kind: "invalid-field-name", value } };
  }
  // The single place the FieldName brand is minted: validation ran just above.
  return { ok: true, value: value as FieldName };
}

/** Pose a presence guard (`when mark`): holds when the field is present. */
export function presenceGuard(args: { field: string }): DisplayResult<DisplayGuard> {
  const field = parseFieldName(args.field);
  if (!field.ok) return field;
  return { ok: true, value: { kind: "presence", field: field.value } };
}

/** Pose a comparison guard (`when (mark > 0)`). */
export function comparisonGuard(args: {
  field: string;
  operator: ComparisonOperator;
  value: DisplayValue;
}): DisplayResult<DisplayGuard> {
  const field = parseFieldName(args.field);
  if (!field.ok) return field;
  return {
    ok: true,
    value: {
      kind: "comparison",
      field: field.value,
      operator: args.operator,
      value: args.value,
    },
  };
}

/** Pose a closed-set guard (`when mark in {1, 2}`); the set must not be empty. */
export function closedSetGuard(args: {
  field: string;
  values: readonly DisplayValue[];
}): DisplayResult<DisplayGuard> {
  const field = parseFieldName(args.field);
  if (!field.ok) return field;
  if (args.values.length === 0) {
    return { ok: false, error: { kind: "empty-closed-set", field: field.value } };
  }
  return { ok: true, value: { kind: "closed-set", field: field.value, values: args.values } };
}

/** The ordering tests of the four ordering operators, as named data. */
const ORDERING_TESTS: Readonly<
  Record<Exclude<ComparisonOperator, "=" | "!=">, (order: number) => boolean>
> = {
  ">": (order) => order > 0,
  "<": (order) => order < 0,
  ">=": (order) => order >= 0,
  "<=": (order) => order <= 0,
};

/**
 * The order of a value against a reference: a number when both are
 * numbers, -1/0/1 when both are strings, undefined when the pair is
 * not comparable (mixed types, booleans, null).
 */
function orderOf(args: { value: DisplayValue; against: DisplayValue }): number | undefined {
  if (typeof args.value === "number" && typeof args.against === "number") {
    return args.value - args.against;
  }
  if (typeof args.value === "string" && typeof args.against === "string") {
    if (args.value < args.against) return -1;
    if (args.value > args.against) return 1;
    return 0;
  }
  return undefined;
}

/**
 * Apply one comparison to a data value. `=` and `!=` are strict
 * type-and-value equality; the ordering operators compare two numbers
 * or two strings and hold on nothing else. An absent value never
 * holds.
 */
function compareValues(args: {
  value: DisplayValue | undefined;
  operator: ComparisonOperator;
  against: DisplayValue;
}): boolean {
  const value = args.value;
  if (value === undefined) return false;
  if (args.operator === "=") return value === args.against;
  if (args.operator === "!=") return value !== args.against;
  const order = orderOf({ value, against: args.against });
  if (order === undefined) return false;
  return ORDERING_TESTS[args.operator](order);
}

/**
 * Evaluate one guard against a data record. Guards read the data, not
 * the types: an absent field fails every guard, a type mismatch fails
 * comparison and closed-set guards. Guards never throw.
 */
export function guardHolds(args: { guard: DisplayGuard; data: DisplayData }): boolean {
  const guard = args.guard;
  const value = args.data[guard.field];
  if (guard.kind === "presence") return value !== undefined;
  if (guard.kind === "closed-set") {
    return value !== undefined && guard.values.some((member) => member === value);
  }
  return compareValues({ value, operator: guard.operator, against: guard.value });
}

/**
 * Resolve a display spec against a data record: the first entry
 * whose guard holds wins (first-winning-guard); when no guard holds,
 * the spec's default glyphs are the fallback. Entry order matters
 * only through the first winning guard.
 */
export function resolveDisplay(args: {
  spec: DisplaySpec;
  data: DisplayData;
}): readonly Glyph[] {
  for (const entry of args.spec.entries) {
    if (guardHolds({ guard: entry.guard, data: args.data })) return entry.glyphs;
  }
  return args.spec.defaultGlyphs;
}
