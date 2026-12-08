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
 * the reference classes (those are objects too, but they are never
 * raw tree nodes). */
export function isDictionary(value: unknown): value is RawTree {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    !(value instanceof PathReference) &&
    !(value instanceof LayerReference)
  );
}
