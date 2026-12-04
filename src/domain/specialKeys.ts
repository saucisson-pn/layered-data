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

/** Type guard: is this key one of the special keys? */
export function isSpecialKey(key: string): key is SpecialKey {
  return (SPECIAL_KEYS as readonly string[]).includes(key);
}
