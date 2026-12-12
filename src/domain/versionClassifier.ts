// The workshop version classifier (the versioning ADR, draft, rule
// on assigned levels; the original's workshop-classifier issue over
// the original's versioning ADR). This module's comments carry no
// digits on purpose: the mutation gate below refuses an equivalent
// survivor, and a digit inside a comment is erased at run time - a
// mutant the strongest judge cannot kill.
//
// The workshop assigns PATCH / MINOR / MAJOR by inspecting the diff
// between two versions of a formalism - the author never chooses:
//
//   PATCH - no semantic difference (identical trees);
//   MINOR - pure additions: new keys, new aliases; no existing key
//           modified or removed, no first provider displaced;
//   MAJOR - everything else (removal, modification, displacement).
//
// The comparison is structural and order-sensitive where order is
// semantic (a reordered `refines` list displaces a first provider,
// hence MAJOR). This module is safety-critical: it carries its own
// mutation gate with a measured baseline (harnesses/mutation), the
// strictest of the repository - a survived mutant here is a version
// number the workshop got wrong.

import { isDictionary, LayerReference, PathReference } from "./addresses.ts";
import type { RawTree, RawValue } from "./addresses.ts";

/** The three levels the workshop assigns, from the most to the least permissive. */
export type VersionLevel = "PATCH" | "MINOR" | "MAJOR";

/** Every level, in assignment order; the classifier's verdicts never leave this set. */
export const VERSION_LEVELS: readonly VersionLevel[] = ["PATCH", "MINOR", "MAJOR"];

/** Fields of the raw-value comparisons. */
export interface RawValuesEqualOptions {
  readonly first: RawValue;
  readonly second: RawValue;
}

/** Whether two layer paths are the same segments in the same order. */
function pathsEqual(options: { readonly first: readonly string[]; readonly second: readonly string[] }): boolean {
  return (
    options.first.length === options.second.length &&
    options.first.every((segment, index) => segment === options.second[index])
  );
}

/**
 * Structural equality of two raw values: dictionaries key by key in
 * order, arrays element by element in order, references by their
 * target and pinned major, scalars by value. An AddressView never
 * appears in a raw tree (the contract of addresses.ts), so it has no
 * case here.
 */
export function rawValuesEqual(options: RawValuesEqualOptions): boolean {
  const { first, second } = options;
  if (first === second) return true;
  if (isDictionary(first) && isDictionary(second)) return rawTreesEqual({ first, second });
  if (Array.isArray(first) && Array.isArray(second)) {
    return (
      first.length === second.length &&
      first.every((item, index) => rawValuesEqual({ first: item, second: second[index] ?? null }))
    );
  }
  if (first instanceof PathReference && second instanceof PathReference) {
    return first.anchor === second.anchor && pathsEqual({ first: first.path, second: second.path }) && first.major === second.major;
  }
  if (first instanceof LayerReference && second instanceof LayerReference) {
    return first.layer === second.layer && first.major === second.major;
  }
  return false;
}

/** Fields of the raw-tree comparison. */
export interface RawTreesEqualOptions {
  readonly first: RawTree;
  readonly second: RawTree;
}

/**
 * Strict structural equality of two trees: same keys, same order,
 * equal values. Reordered keys are unequal even with equal values -
 * order is semantic.
 */
export function rawTreesEqual(options: RawTreesEqualOptions): boolean {
  const firstKeys = Object.keys(options.first);
  const secondKeys = Object.keys(options.second);
  if (firstKeys.length !== secondKeys.length) return false;
  return firstKeys.every(
    (key, index) => key === secondKeys[index] && rawValuesEqual({ first: options.first[key] ?? null, second: options.second[key] ?? null }),
  );
}

/** Fields of the pure-value-addition test. */
export interface IsPureValueAdditionOptions {
  readonly previous: RawValue;
  readonly next: RawValue;
}

/**
 * Whether `next` is a pure addition over `previous`: equal, or a
 * list whose previous items are an ordered prefix (an appended alias
 * never displaces a first provider), or a dictionary that is a pure
 * addition. Anything else - modification, removal, reorder - is not.
 */
export function isPureValueAddition(options: IsPureValueAdditionOptions): boolean {
  const { previous, next } = options;
  if (rawValuesEqual({ first: previous, second: next })) return true;
  if (Array.isArray(previous) && Array.isArray(next)) {
    return (
      previous.length <= next.length &&
      previous.every((item, index) => rawValuesEqual({ first: item, second: next[index] ?? null }))
    );
  }
  if (isDictionary(previous) && isDictionary(next)) {
    return isPureAddition({ previous, next });
  }
  return false;
}

/** Fields of the pure-addition test. */
export interface IsPureAdditionOptions {
  readonly previous: RawTree;
  readonly next: RawTree;
}

/**
 * Whether `next` is a pure addition over `previous`: every key of
 * `previous` present in `next` with a pure-addition value, in the
 * same relative order; `next` may add keys (new members, aliases) at
 * any position. A key whose value changed, a removed key, or an
 * existing key moved is NOT a pure addition.
 */
export function isPureAddition(options: IsPureAdditionOptions): boolean {
  const { previous, next } = options;
  const nextKeys = Object.keys(next);
  const nextIndex = new Map(nextKeys.map((key, index) => [key, index]));
  // The cursor is the index of the previous key's last occurrence
  // seen; null before the first key - a sentinel with no literal in
  // it, so the displacement rule cannot be mutated into a wider or
  // narrower window by a digit change (the classifier's mutation
  // gate allows no equivalent mutant).
  let cursor: number | null = null;
  for (const key of Object.keys(previous)) {
    const index = nextIndex.get(key);
    if (index === undefined) return false; // removed key
    if (cursor !== null && index < cursor) return false; // existing key displaced
    cursor = index;
    if (!isPureValueAddition({ previous: previous[key] ?? null, next: next[key] ?? null })) {
      return false; // modified value
    }
  }
  return true;
}

/** Fields of the classification. */
export interface ClassifyVersionDiffOptions {
  readonly previous: RawTree;
  readonly next: RawTree;
}

/**
 * Classifies the diff between two versions of a formalism: PATCH when
 * the trees are structurally equal, MINOR when the next is a pure
 * addition over the previous, MAJOR otherwise. The verdict is
 * computed, never declared - the level feeds the version stamping of
 * the versioning contract and the freeze stamps it.
 */
export function classifyVersionDiff(options: ClassifyVersionDiffOptions): VersionLevel {
  if (rawTreesEqual({ first: options.previous, second: options.next })) return "PATCH";
  if (isPureAddition({ previous: options.previous, next: options.next })) return "MINOR";
  return "MAJOR";
}
