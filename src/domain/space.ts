/**
 * The space kernel (issue 13): a space is an ordered stack of layers -
 * value trees with string keys - read with first-wins semantics, the own
 * layer first. This module is the innermost domain layer: pure
 * computation over data, no I/O, no imports.
 */

/** A node of a layer tree: leaves are JSON-shaped values, subtrees are plain objects. */
export type LayerNode =
  | string
  | number
  | boolean
  | null
  | LayerNode[]
  | { [key: string]: LayerNode };

/** A layer: a value tree with string keys. Arrays are leaf values, not subtrees. */
export type Layer = Readonly<{ [key: string]: LayerNode }>;

declare const ADDRESS_BRAND: unique symbol;

/**
 * An address: a path of string keys from the space root. The empty address
 * is the root. Branded: only parseAddress mints one, so an invalid segment
 * cannot enter the kernel without passing the parse boundary.
 */
export type Address = readonly string[] & { readonly [ADDRESS_BRAND]: "Address" };

/** A space: layers ordered by priority, the own (root) layer first. */
export type Space = Readonly<{ layers: readonly Layer[] }>;

/** Anchors: named addresses pinned in a space. */
export type Anchors = Readonly<Record<string, Address>>;

/** How a read resolved: the own layer defined it, a deeper layer did, or nothing did. */
export type ReadStatus = "own" | "inherited" | "absent";

/** The outcome of reading an address in a space. */
export type SpaceRead =
  | { status: "own" | "inherited"; value: LayerNode }
  | { status: "absent" };

/** Typed domain errors of the space kernel; causes are preserved in the fields. */
export type SpaceError =
  | { kind: "invalid-address"; value: string }
  | { kind: "not-a-subtree"; address: Address }
  | { kind: "unknown-anchor"; name: string }
  | { kind: "empty-space" };

/** Expected errors are values: a fallible kernel operation returns this. */
export type SpaceResult<T> = { ok: true; value: T } | { ok: false; error: SpaceError };

/** The memo journal: closures memoized by the stable content key of their layer stack. */
export type MemoJournal = Readonly<{ entries: ReadonlyMap<string, Layer> }>;

/** The empty journal every space starts from. */
export const EMPTY_JOURNAL: MemoJournal = { entries: new Map() };

const ADDRESS_SEPARATOR = ".";

/** The index of the own layer in the stack: the first layer wins reads. */
const OWN_LAYER_INDEX = 0;

/** Type guard: a node is a subtree when it is a plain, non-array object. */
export function isSubtree(value: unknown): value is { [key: string]: LayerNode } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Parse a dot-separated address string; the empty string is the root address. */
export function parseAddress(value: string): SpaceResult<Address> {
  const segments: readonly string[] = value === "" ? [] : value.split(ADDRESS_SEPARATOR);
  if (segments.some((segment) => segment === "")) {
    return { ok: false, error: { kind: "invalid-address", value } };
  }
  // The single place the Address brand is minted: validation ran just above.
  return { ok: true, value: segments as Address };
}

/** Format an address as a dot-separated string; the root address formats as "". */
export function formatAddress(address: Address): string {
  return address.join(ADDRESS_SEPARATOR);
}

/** Recursively freeze an object graph so observed results are immutable. */
function deepFreeze<T extends object>(args: { node: T; seen: Set<object> }): T {
  const node = args.node;
  const seen = args.seen;
  if (seen.has(node)) return node;
  seen.add(node);
  if (Array.isArray(node)) {
    for (const element of node) deepFreeze({ node: element, seen });
  } else {
    for (const value of Object.values(node)) deepFreeze({ node: value, seen });
  }
  return Object.freeze(node);
}

/**
 * Build a space from layers, own layer first. The layers are deep-frozen:
 * a space never mutates, and neither does anything observed from it.
 */
export function makeSpace(args: { layers: readonly Layer[] }): SpaceResult<Space> {
  if (args.layers.length === 0) return { ok: false, error: { kind: "empty-space" } };
  const seen = new Set<object>();
  const layers = args.layers.map((layer) => deepFreeze({ node: layer, seen }));
  return { ok: true, value: { layers: Object.freeze(layers) } };
}

/** Read an address in one layer; undefined when the layer does not define it. */
export function readLayer(args: { layer: Layer; address: Address }): LayerNode | undefined {
  let node: LayerNode = args.layer;
  for (const segment of args.address) {
    if (!isSubtree(node)) return undefined;
    // LayerNode has no undefined member, so an undefined read means absent.
    const next: LayerNode | undefined = node[segment];
    if (next === undefined) return undefined;
    node = next;
  }
  return node;
}

/**
 * Read an address in a space, first-wins: the own layer (first in the
 * stack) is consulted before any deeper layer. The status names the
 * layer that won, or that no layer defined the address.
 */
export function readSpace(args: { space: Space; address: Address }): SpaceRead {
  for (const [index, layer] of args.space.layers.entries()) {
    const value = readLayer({ layer, address: args.address });
    if (value !== undefined) {
      return { status: index === OWN_LAYER_INDEX ? "own" : "inherited", value };
    }
  }
  return { status: "absent" };
}

/**
 * Merge two nodes first-wins: the high-priority node shadows the
 * low-priority one, unless both are subtrees, which merge recursively.
 */
function mergeNodes(args: { high: LayerNode; low: LayerNode }): LayerNode {
  if (!isSubtree(args.high) || !isSubtree(args.low)) return args.high;
  const merged: { [key: string]: LayerNode } = { ...args.low };
  for (const [key, highValue] of Object.entries(args.high)) {
    const lowValue = merged[key];
    merged[key] = lowValue === undefined ? highValue : mergeNodes({ high: highValue, low: lowValue });
  }
  return merged;
}

/**
 * Close a space: merge every layer into one tree, first-wins at every
 * address - the own layer's node shadows deeper layers unless both sides
 * are subtrees, which merge recursively. The result is deep-frozen.
 */
export function closure(args: { space: Space }): Layer {
  let merged: { [key: string]: LayerNode } = {};
  for (const layer of [...args.space.layers].reverse()) {
    const next = mergeNodes({ high: layer, low: merged });
    merged = isSubtree(next) ? next : merged;
  }
  return deepFreeze({ node: merged, seen: new Set() });
}

/**
 * Re-root a space at an address: the closure of the result equals the
 * subtree of the original closure at that address. Fails when the
 * address does not resolve to a subtree.
 */
export function reRoot(args: { space: Space; address: Address }): SpaceResult<Space> {
  const target = readSpace({ space: args.space, address: args.address });
  if (target.status === "absent" || !isSubtree(target.value)) {
    return { ok: false, error: { kind: "not-a-subtree", address: args.address } };
  }
  const layers = args.space.layers.map((layer) => {
    const value = readLayer({ layer, address: args.address });
    return isSubtree(value) ? value : {};
  });
  return makeSpace({ layers });
}

/** Resolve a named anchor to its address and its read in the space. */
export function resolveAnchor(args: {
  space: Space;
  anchors: Anchors;
  name: string;
}): SpaceResult<{ address: Address; read: SpaceRead }> {
  const address = args.anchors[args.name];
  if (address === undefined) {
    return { ok: false, error: { kind: "unknown-anchor", name: args.name } };
  }
  return { ok: true, value: { address, read: readSpace({ space: args.space, address }) } };
}

/** Stable serialization with sorted keys: equal trees give equal strings. */
function stableStringify(node: unknown): string {
  if (Array.isArray(node)) return `[${node.map(stableStringify).join(",")}]`;
  if (isSubtree(node)) {
    const body = Object.keys(node)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(node[key])}`)
      .join(",");
    return `{${body}}`;
  }
  return JSON.stringify(node) ?? "null";
}

/** The journal key of a layer stack: the stable serialization of its layers. */
export function journalKey(args: { layers: readonly Layer[] }): string {
  return stableStringify(args.layers);
}

/**
 * Close a space through the memo journal: an unchanged layer stack
 * returns the identical (===) frozen closure and the journal untouched;
 * a changed stack recomputes and records a new entry. Journals are
 * values: the function returns a new journal, it never mutates.
 */
export function memoizedClosure(args: {
  journal: MemoJournal;
  space: Space;
}): { closure: Layer; journal: MemoJournal } {
  const key = journalKey({ layers: args.space.layers });
  const hit = args.journal.entries.get(key);
  if (hit !== undefined) return { closure: hit, journal: args.journal };
  const computed = closure({ space: args.space });
  const entries = new Map(args.journal.entries);
  entries.set(key, computed);
  return { closure: computed, journal: { entries } };
}

/**
 * Invalidate the journal entry of a layer stack - the exact protocol: a
 * stack whose content changed is dropped, so the next memoizedClosure
 * recomputes instead of serving the stale closure.
 */
export function invalidate(args: { journal: MemoJournal; space: Space }): MemoJournal {
  const key = journalKey({ layers: args.space.layers });
  if (!args.journal.entries.has(key)) return args.journal;
  const entries = new Map(args.journal.entries);
  entries.delete(key);
  return { entries };
}
