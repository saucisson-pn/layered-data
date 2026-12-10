// The special keys of the layer language: everything in a raw layer
// tree that is NOT a designed member. They never surface as members,
// but most of them are readable at an address (rebuild plan items 13
// and 15).
//
//   - `refines` - the refinement entries of a node;
//   - `implicits` - entries copied into every non-special child at
//     desugaring time (late binding preserved: copied unresolved);
//   - `specification` - the node typing this one;
//   - `anchors` / `defaults` - anchor prefixes and default values;
//   - `checks` - the check tags the node carries;
//   - `check-definitions` - the check couples the node declares: the
//     container is INTERNAL, the surface language fills it through
//     the `check` act alone, and it accumulates - a couple is never
//     replaced;
//   - `bindings` - slot bindings of the checks;
//   - `note` - the comment of a layer is DATA, never a visible member;
//   - `tests` - the expected-reads contract of a layer.

/** The closed set of the special keys. Exhaustiveness of every future
 * switch over it is checked with a never guard. */
export type SpecialKey =
  | "refines"
  | "implicits"
  | "specification"
  | "anchors"
  | "defaults"
  | "checks"
  | "check-definitions"
  | "bindings"
  | "note"
  | "tests";

/** All special keys, in specification order. */
export const SPECIAL_KEYS: readonly SpecialKey[] = [
  "refines",
  "implicits",
  "specification",
  "anchors",
  "defaults",
  "checks",
  "check-definitions",
  "bindings",
  "note",
  "tests",
];

/** The `refines` special key as a named constant: never a repeated
 * literal wherever the kernel or a harness touches refinement
 * entries. */
export const REFINES_KEY: SpecialKey = "refines";

/** The `implicits` special key as a named constant: never a repeated
 * literal wherever the desugaring pass reads or copies it. */
export const IMPLICITS_KEY: SpecialKey = "implicits";

/** Type guard: is this key one of the special keys? */
export function isSpecialKey(key: string): key is SpecialKey {
  return SPECIAL_KEYS.some((specialKey) => specialKey === key);
}


/** The compiled prefix of a note key: the compiler parks the note
 * lines of an act beside the act, under this prefix plus the act's
 * key. Internal data of the compilation, never a designed member. */
export const NOTE_KEY_PREFIX = "__note:";

/** The compiled prefix of a display guard key: the compiler parks the
 * `when` guard of a member beside it, under this prefix plus the
 * member's key. Internal data of the compilation, never a designed
 * member. Every walk over a compiled tree excludes both prefixes
 * through these constants - never a repeated literal. */
export const GUARD_KEY_PREFIX = "__when:";