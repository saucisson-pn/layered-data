// The desugaring pass of the specification (section 8, obligations
// O12 to O14): the implicits entries of a node, read first-wins
// through the closure (hence inherited by the models), are copied
// UNRESOLVED into the refines of the node's non-special dictionary
// children - one pass per layer, in the topological order of the
// layers (the sources first), so that an inherited implicits value
// is read against the already desugared sources (obligation O13).
// The copy is idempotent (obligation O12): the structural equality
// of the entries recognizes an already-copied entry and skips it.
//
// The mechanism lives OUTSIDE the Space class on purpose (the
// reference repository keeps it outside too): the kernel stays a
// reading machine, and this pass is a rewrite of the raw trees -
// the one consumer that mutates them. The corpus carries zero
// implicits entries (measured: no .ld act emits them, no tree of
// the 121 files holds the key), so the pass is measured over
// dedicated trees by the specification harness (rebuild plan item
// 12); the language grows its implicits act when a corpus needs it.

import { type LayerName, type LayerPath, asLayerName, asPathSegment } from "./identifiers.ts";
import {
  type Address,
  LayerReference,
  PathReference,
  type RawTree,
  type RawValue,
  isDictionary,
} from "./addresses.ts";
import { isSpecialKey } from "./specialKeys.ts";
import type { Space } from "./space.ts";

/** The concrete address a view designates: the FIRST source of the
 * address's closure - the most specific address that defines it -
 * or the address itself when the closure is empty. The checks read
 * through it (a member's view may resolve elsewhere; the judgment
 * names the concrete node, specification section 9). */
export function designatedAddress({
  space,
  layer,
  path,
}: {
  space: Space;
  layer: LayerName;
  path: LayerPath;
}): Address | null {
  const sources = space.closure({ layer, path });
  return sources.length > 0 ? (sources[0] ?? null) : null;
}

/** The topological order of the layers (obligation O13): every
 * layer AFTER the layers its root refines - a depth-first walk
 * over the root layer references, in the insertion order of the
 * record. The space must be acyclic at layer level (specification
 * section 3); on a cycle this walk still terminates and produces
 * an arbitrary order, the cycle guard neutralizes the reading. */
export function layerOrder(trees: Record<string, RawTree>): LayerName[] {
  const order: LayerName[] = [];
  const placed = new Set<string>();
  const place = (name: LayerName): void => {
    if (placed.has(name)) return;
    placed.add(name);
    const root = trees[name];
    if (root !== undefined) {
      const rootEntries = root["refines"];
      if (Array.isArray(rootEntries)) {
        for (const entry of rootEntries) {
          if (entry instanceof LayerReference) place(entry.layer);
        }
      }
    }
    order.push(name);
  };
  for (const name of Object.keys(trees)) place(asLayerName(name));
  return order;
}

/** Structural equality of two refinement entries: two path
 * references by anchor and path, two layer references by layer,
 * anything else by the value itself. The equality deduplicates
 * the desugaring copy - it never resolves (late binding kept). */
const entriesEqual = (first: RawValue, second: RawValue): boolean => {
  if (first instanceof PathReference && second instanceof PathReference) {
    return first.anchor === second.anchor && first.path.join("\u0001") === second.path.join("\u0001");
  }
  if (first instanceof LayerReference && second instanceof LayerReference) {
    return first.layer === second.layer;
  }
  return first === second;
};

/** One desugaring pass over one layer: the pre-order walk of the
 * layer's raw tree, in key insertion order. At each node that has
 * non-special dictionary children, the implicits value - the
 * first unresolved value in the closure of the node, hence
 * inherited by the models - is copied, entry by entry, into the
 * refines of every child that does not carry the entry yet. An
 * empty list copies nothing; a missing implicits copies nothing.
 * Exported: the specification harness measures the pass against
 * the topological order (obligation O13) by driving the layers
 * in the wrong order too. */
export const desugarLayer = (space: Space, layer: LayerName): void => {
  const root = space.layers[layer];
  if (root === undefined) return;
  const walk = (node: RawTree, path: LayerPath): void => {
    const children: Array<[string, RawTree]> = [];
    for (const key of Object.keys(node)) {
      const child = node[key];
      if (!isSpecialKey(key) && isDictionary(child)) children.push([key, child]);
    }
    if (children.length > 0) {
      const implicits = space.rawValue({ layer, path, key: "implicits" });
      if (implicits !== null) {
        const entries: RawValue[] = Array.isArray(implicits) ? implicits : [implicits];
        if (entries.length > 0) {
          for (const [, child] of children) {
            if (!Array.isArray(child["refines"])) child["refines"] = [];
            const refinements = child["refines"];
            for (const entry of entries) {
              if (!refinements.some((existing) => entriesEqual(existing, entry))) {
                refinements.push(entry);
              }
            }
          }
        }
      }
    }
    for (const [key, child] of children) walk(child, [...path, asPathSegment(key)]);
  };
  walk(root, []);
};

/** Desugar a whole space: every layer, in topological order. The
 * pass mutates the raw trees the space holds (the same object
 * references the caller assembled); a fresh measurement of the
 * space wants a fresh Space over the trees afterwards, or the
 * memo journal of the reading space answers from entries computed
 * before the rewrite. */
export function desugarSpace(space: Space): void {
  for (const layer of layerOrder(space.layers)) desugarLayer(space, layer);
}
