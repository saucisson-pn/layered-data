// References and raw layer trees.
//
// Three notions live here and stay distinct on purpose:
//   - a reference (`@anchor/first/second`, `@layer`) is what the
//     language WRITES: unresolved, it keeps late binding;
//   - a raw tree is the value dictionary the compiler emits for one
//     layer - the exact shape the space kernel (item 13) reads;
//   - narrowing a value to a raw tree is a type guard, never a bare
//     boolean check (docs/rules.md).

import { type LayerName, type LayerPath } from "./identifiers.ts";

/** A reference to a node: `@anchor/first/second`, re-rootable. The
 * optional `major` is a pinned major version (`@anchor@2`, rebuild
 * plan items 32 and 34) - null when the reference is unpinned. */
export class PathReference {
  readonly anchor: LayerName;
  readonly path: LayerPath;
  readonly major: number | null;

  constructor({ anchor, path, major = null }: { anchor: LayerName; path: LayerPath; major?: number | null }) {
    this.anchor = anchor;
    this.path = path;
    this.major = major;
  }
}

/** A reference to a whole layer: `@layer`, optionally major-pinned
 * (`@layer@2`). */
export class LayerReference {
  readonly layer: LayerName;
  readonly major: number | null;

  constructor({ layer, major = null }: { layer: LayerName; major?: number | null }) {
    this.layer = layer;
    this.major = major;
  }
}

/** An address: a layer and a path within it - the pair every read,
 * closure and anchor of the space kernel walks (rebuild plan item
 * 13; specification section 2). */
export type Address = [LayerName, LayerPath];

/** Whether two addresses designate the same node: the same layer
 * and the same segments, in order. */
export function addressesEqual({ first, second }: { first: Address; second: Address }): boolean {
  return (
    first[0] === second[0] &&
    first[1].length === second[1].length &&
    first[1].every((segment, index) => segment === second[1][index])
  );
}

/** An address view: the internal product of a read - the sub-address
 * or the designated node a key opened, always re-rooted in the
 * reading layer (specification section 1: AddrView; section 6). It
 * is never posited in data, only ever returned. */
export class AddressView {
  readonly layer: LayerName;
  readonly path: LayerPath;

  constructor({ layer, path }: { layer: LayerName; path: LayerPath }) {
    this.layer = layer;
    this.path = path;
  }
}

/** The raw tree of one layer, as the compiler emits it. */
export type RawTree = { [key: string]: RawValue };

/** A raw value: a tree, a list, a reference, or a scalar. */
export type RawValue =
  | RawTree
  | RawValue[]
  | PathReference
  | LayerReference
  | string
  | number
  | boolean
  | null;

/** Narrow test: a plain mutable dictionary - not an array, not one of
 * the address classes (those are objects too, but they are never raw
 * tree nodes). */
export function isDictionary(value: unknown): value is RawTree {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    !(value instanceof PathReference) &&
    !(value instanceof LayerReference) &&
    !(value instanceof AddressView)
  );
}
