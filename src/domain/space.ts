// The space kernel (rebuild plan item 13; normative specification
// docs/specification.md, sections 1 to 10).
//
// A space is an assembled stack of layers - raw value trees keyed by
// strings. Reading at an address (a layer, a path) walks the closure
// of that address - the ordered, deduplicated list of the addresses
// that define it, from the most specific to the most generic - and
// the first source that provides a key wins. References are resolved
// at read time, re-rooted in the reading layer (late binding); a
// union entry carries every concrete source of its designated view
// (union shadow). Closures are memoized, and the memo is
// invalidated by the touch journal: an entry dies exactly when a
// write event posterior to its computation covers one of its
// dependencies. On a space nobody touches, every entry is valid in
// O(1) and the results never depend on call order.
//
// The kernel is TOTAL: it never throws. The events it ignores - a
// cycle guard, a refinement entry that designates nothing - are
// recorded as typed diagnostics, observable, never thrown.
//
// Out of scope here (later items): desugaring (12), the checks
// registry and validation (15), the display guards (16), the trace
// collector of the workshop panels.

import { type LayerName, type LayerPath, asLayerName, asPathSegment, encodeKeySegment, flatAddressKey } from "./identifiers.ts";
import { type Address, AddressView, PathReference, LayerReference, type RawTree, type RawValue, isDictionary } from "./addresses.ts";
import { fact, type MessageFact } from "./messages.ts";
import { REFINES_KEY, SPECIAL_KEYS } from "./specialKeys.ts";

/** The observable statuses of a read, in walk order (specification
 * section 6, obligation O8): a source provides the key, declares it
 * transparent (the abstract slot stays silent), or does not know it. */
export type ReadStatus = "provides" | "transparent" | "absent";

/** What one source of the closure reported about one key - the
 * observable scan of a read (the workshop panel and the conformance
 * harness read this). */
export interface ReadObservation {
  source: Address;
  status: ReadStatus;
  raw: RawValue;
}

/** One ignored event of the total kernel, recorded, never thrown.
 * The address is the pair whose closure or entry was ignored. The
 * checks (item 15) add their own ignored events: a label the
 * registry does not know, an algorithm the data promised but the
 * kernel does not bind, a formula the interpreter cannot read or
 * budget, a check whose required slots are unbound at the judged
 * address. */
export interface SpaceDiagnostic {
  kind:
    | "cycle-guard"
    | "entry-ignored"
    | "label-unknown"
    | "algorithm-missing"
    | "unreadable-formula"
    | "exhausted-formula"
    | "check-vacant";
  address: Address;
  fact: MessageFact;
}

/** The resolution of one reference (specification section 4): an
 * address was reached, or the path ended on a terminal value - a
 * scalar or a list, never a dictionary, a read turns a dictionary
 * into a view. Null: the anchor was not found, or the path was
 * interrupted. */
export type Resolution = { address: Address } | { value: RawValue } | null;

/** One resolved refinement entry: the designated address (possibly
 * re-rooted through a view) and the view it was resolved through. */
export interface ResolvedEntry {
  designated: Address;
  view: Address;
}

/** One memoized closure: the result, its dependencies (the raw reads
 * of its computation), and the generation of the journal it was
 * computed at (specification section 10). */
interface ClosureMemoEntry {
  list: Address[];
  dependencies: Set<string>;
  generation: number;
}

/** One closure computation in flight - the cycle guard's frame. It
 * collects the dependencies of the computation and carries the
 * taint of a cycle re-entry: a tainted frame's result depends on
 * call order and must never be memoized (obligation O17). */
class ClosureFrame {
  dependencies = new Set<string>();
  tainted = false;
}

/** One event of the touch journal: the write protocol's declared
 * path, as an exact-prefix key (a dependency is covered iff the
 * event's path is an exact prefix of the dependency's path, segment
 * by segment: `places` never covers `places2`). */
interface TouchEvent {
  key: string;
  pathLength: number;
}

// ---- exact-prefix keys ------------------------------------------------------
// A dependency is "layer \u0001 seg \u0001 ... \u0002" - the terminator makes
// the prefix test exact at segment boundaries; an event is the same
// without the terminator. An empty path (the whole layer) is the
// layer prefix alone. Every segment is escaped (encodeKeySegment):
// a quoted key containing a separator can never alias another
// address - the flat-key twin of the trie interning of the original
// kernel.

const KEY_SEPARATOR = "\u0001";
const KEY_TERMINATOR = "\u0002";

function addressKey({ layer, path }: { layer: LayerName; path: LayerPath }): string {
  return flatAddressKey({ layer, path });
}

function dependencyKey({ layer, path }: { layer: LayerName; path: LayerPath }): string {
  return flatAddressKey({ layer, path }) + KEY_TERMINATOR;
}

function eventKey({ layer, path }: { layer: LayerName; path: LayerPath }): TouchEvent {
  return { key: flatAddressKey({ layer, path }), pathLength: path.length };
}

/** Does the event cover the dependency? Same layer, and the event's
 * path is an exact prefix of the dependency's path (an empty event
 * path covers the whole layer). */
function eventCoversDependency({ event, dependency }: { event: TouchEvent; dependency: string }): boolean {
  if (event.pathLength === 0) return dependency.startsWith(event.key);
  return dependency.startsWith(event.key + KEY_SEPARATOR) || dependency === event.key + KEY_TERMINATOR;
}

/** The raw `refines` entries of a node, always an array (the
 * compiler emits arrays; anything else reads as no entries). */
function refinesOf(node: RawTree): RawValue[] {
  const entries = node[REFINES_KEY];
  return Array.isArray(entries) ? entries : [];
}

/** The space: an assembled stack of layers with address-based
 * closure, first-wins reading, and the invalidatable memo. */
export class Space {
  /** The layers of the space, as the compiler emits them. */
  readonly layers: Record<string, RawTree>;

  /** The ignored events of the total kernel, in deterministic
   * order, deduplicated. The kernel records, it never judges. */
  readonly diagnostics: SpaceDiagnostic[] = [];

  private readonly memo = new Map<string, ClosureMemoEntry>();
  private readonly seenDiagnostics = new Set<string>();
  private readonly frames = new Map<string, ClosureFrame>();
  private readonly frameStack: string[] = [];
  private readonly journal: TouchEvent[] = [];
  private journalBase = 0;

  constructor(layers: Record<string, RawTree>) {
    this.layers = layers;
  }

  // ---- raw reads (specification section 2) ------------------------------

  /** Raw: descends the path in the layer; the node reached if it is
   * a dictionary, null in every other case (a scalar is never
   * visible as a node - obligation O1). Every raw read during a
   * closure is a dependency of the entry being computed. */
  raw({ layer, path }: { layer: LayerName; path: LayerPath }): RawTree | null {
    this.currentFrame()?.dependencies.add(dependencyKey({ layer, path }));
    let node: RawValue | undefined = this.layers[layer];
    if (node === undefined) return null;
    for (const segment of path) {
      if (!isDictionary(node)) return null;
      node = node[segment];
      if (node === undefined) return null;
    }
    return isDictionary(node) ? node : null;
  }

  /** Raw value: the first unresolved value of the key in the closure
   * of the address, null values ignored (first-wins, late binding
   * preserved - desugaring copies entries without resolving them). */
  rawValue({ layer, path, key }: { layer: LayerName; path: LayerPath; key: string }): RawValue {
    for (const [sourceLayer, sourcePath] of this.closure({ layer, path })) {
      const node = this.raw({ layer: sourceLayer, path: sourcePath });
      if (node !== null && key in node) {
        const value = node[key];
        if (value !== null && value !== undefined) return value;
      }
    }
    return null;
  }

  // ---- anchors (specification section 5) --------------------------------

  /** The anchors of an address: the ordered union, over the sources
   * of its closure, of the last segment of each source's path - or
   * the layer name for a root source (obligation O7). An address
   * whose closure is in flight contributes nothing (cycle
   * prudence). */
  anchorsAt({ layer, path }: { layer: LayerName; path: LayerPath }): string[] {
    if (this.frames.has(addressKey({ layer, path }))) return [];
    const anchors: string[] = [];
    for (const [sourceLayer, sourcePath] of this.closure({ layer, path })) {
      const anchor =
        sourcePath.length > 0 ? (sourcePath[sourcePath.length - 1] ?? sourceLayer) : sourceLayer;
      if (!anchors.includes(anchor)) anchors.push(anchor);
    }
    return anchors;
  }

  /** The refines entries of the first source of the closure that
   * carries them, in closure order. */
  refinesAt({ layer, path }: { layer: LayerName; path: LayerPath }): RawValue[] {
    for (const [sourceLayer, sourcePath] of this.closure({ layer, path })) {
      const node = this.raw({ layer: sourceLayer, path: sourcePath });
      if (node !== null && REFINES_KEY in node) return refinesOf(node);
    }
    return [];
  }

  // ---- closure (specification section 3) ---------------------------------

  /** The closure of an address: the ordered, deduplicated list of
   * the addresses that define it, from the most specific to the
   * most generic (obligations O2 to O5). Memoized; a cycle
   * re-entry returns an empty list and taints the frames in
   * progress, and a tainted result is never memoized. */
  closure({ layer, path }: { layer: LayerName; path: LayerPath }): Address[] {
    const key = addressKey({ layer, path });
    const memoEntry = this.memo.get(key);
    if (memoEntry !== undefined && this.isMemoEntryValid(memoEntry)) {
      // Composition: the parent computation inherits the
      // dependencies of the entry it reads - otherwise its own
      // memo would be blind (obligation O18).
      this.inheritDependencies({ dependencies: memoEntry.dependencies });
      return memoEntry.list;
    }
    if (this.frames.has(key)) {
      // Cycle guard (obligation O5): taint the frames from the
      // re-entry point up - their results depend on call order.
      this.taintCycle({ key, layer, path });
      return [];
    }
    const frame = new ClosureFrame();
    // The own raw node is always read: the own path is a dependency.
    frame.dependencies.add(dependencyKey({ layer, path }));
    this.frames.set(key, frame);
    this.frameStack.push(key);
    let result: Address[];
    try {
      result = this.computeClosure({ layer, path });
    } finally {
      this.frameStack.pop();
      this.frames.delete(key);
      // The parent inherits the dependencies collected here - even
      // from a tainted frame: one must know what was read to avoid
      // memoizing a result born from a truncated computation.
      this.inheritDependencies({ dependencies: frame.dependencies });
    }
    if (!frame.tainted) {
      this.memo.set(key, {
        list: result,
        dependencies: new Set(frame.dependencies),
        generation: this.journal.length + this.journalBase,
      });
    }
    return result;
  }

  /** Merge the dependencies of a finished computation (or memo entry)
   * into the parent frame in progress, when there is one. */
  private inheritDependencies({ dependencies }: { dependencies: Set<string> }): void {
    const parentFrame = this.currentFrame();
    if (parentFrame === undefined) return;
    for (const dependency of dependencies) parentFrame.dependencies.add(dependency);
  }

  /** Taint every frame from the cycle re-entry point up, and record
   * the diagnostic (obligation O5). */
  private taintCycle({ key, layer, path }: { key: string; layer: LayerName; path: LayerPath }): void {
    const reentryIndex = this.frameStack.indexOf(key);
    for (let index = reentryIndex; index < this.frameStack.length; index++) {
      const frameId = this.frameStack[index];
      const frame = frameId === undefined ? undefined : this.frames.get(frameId);
      if (frame !== undefined) frame.tainted = true;
    }
    this.recordDiagnostic({
      kind: "cycle-guard",
      address: [layer, path],
      fact: fact({ code: "cycle-guard" }),
    });
  }

  private computeClosure({ layer, path }: { layer: LayerName; path: LayerPath }): Address[] {
    const currentAddress: Address = [layer, path];
    const base = this.computeBase({ layer, path, currentAddress });
    const { entries, entriesHolder } = this.findEntries({ base, layer, currentAddress });

    const output: Address[] = [];
    const seen = new Set<string>();

    // ---- 1) the own node (obligation O2a).
    const ownAddress = base[0];
    if (ownAddress !== undefined) {
      seen.add(addressKey({ layer: ownAddress[0], path: ownAddress[1] }));
      output.push(ownAddress);
    }
    // ---- 2) the refinement chain of the address, in declared
    // order (obligation O2b: the specific precedes the generic).
    for (const entry of entries) {
      this.pushEntryTarget({ entry, holder: entriesHolder, output, seen, address: currentAddress });
    }
    // ---- 3) the parent's members, never re-expanded (obligation O4).
    for (const baseAddress of base.slice(1)) {
      const key = addressKey({ layer: baseAddress[0], path: baseAddress[1] });
      if (!seen.has(key)) {
        seen.add(key);
        output.push(baseAddress);
      }
    }
    return output;
  }

  /** The base of a closure: the own node, then the parent's members
   * (in the parent's closure order), each kept when its raw exists. */
  private computeBase({ layer, path, currentAddress }: { layer: LayerName; path: LayerPath; currentAddress: Address }): Address[] {
    const base: Address[] = [];
    if (this.raw({ layer, path }) !== null) base.push(currentAddress);
    const lastSegment = path[path.length - 1];
    if (path.length > 0 && lastSegment !== undefined) {
      const currentKey = addressKey({ layer, path });
      for (const [parentLayer, parentPath] of this.closure({ layer, path: path.slice(0, -1) })) {
        // The current address never re-enters its own base as a
        // parent member: its candidate would descend one notch
        // into itself.
        if (addressKey({ layer: parentLayer, path: parentPath }) === currentKey) continue;
        const candidate: Address = [parentLayer, [...parentPath, lastSegment]];
        if (this.raw({ layer: candidate[0], path: candidate[1] }) !== null) base.push(candidate);
      }
    }
    return base;
  }

  /** The entries: the first base member carrying refines provides
   * them; the resolution holder follows it (the re-rooting of
   * entries, specification section 4). */
  private findEntries({ base, layer, currentAddress }: { base: Address[]; layer: LayerName; currentAddress: Address }): { entries: RawValue[]; entriesHolder: Address } {
    for (const baseAddress of base) {
      const node = this.raw({ layer: baseAddress[0], path: baseAddress[1] });
      if (node !== null && REFINES_KEY in node) {
        let entriesHolder: Address = currentAddress;
        if (baseAddress[0] === layer) {
          entriesHolder = [layer, baseAddress[1]];
        } else if (
          baseAddress[1].length > 1 &&
          this.raw({ layer: baseAddress[0], path: baseAddress[1].slice(0, -1) }) !== null
        ) {
          // Re-rooted in the reading layer, never in the origin
          // layer of the member (specification section 4.3).
          entriesHolder = [layer, baseAddress[1]];
        }
        return { entries: refinesOf(node), entriesHolder };
      }
    }
    return { entries: [], entriesHolder: currentAddress };
  }

  /** A designated address whose own raw is null resolves to the
   * first concrete source of its closure - or to nothing. */
  private normalizeTarget(target: Address): Address | null {
    if (this.raw({ layer: target[0], path: target[1] }) !== null) return target;
    const sources = this.closure({ layer: target[0], path: target[1] });
    return sources.length > 0 ? (sources[0] ?? null) : null;
  }

  /** Push the designated address, then the union shadow - every
   * concrete source of the designated view - then, recursively,
   * the refines of that view. */
  private pushTarget({ address, view, output, seen }: { address: Address; view: Address; output: Address[]; seen: Set<string> }): void {
    const key = addressKey({ layer: address[0], path: address[1] });
    if (seen.has(key)) return;
    seen.add(key);
    output.push(address);
    for (const source of this.closure({ layer: view[0], path: view[1] })) {
      const sourceKey = addressKey({ layer: source[0], path: source[1] });
      if (!seen.has(sourceKey)) {
        seen.add(sourceKey);
        output.push(source);
      }
    }
    for (const entry of this.refinesAt({ layer: view[0], path: view[1] })) {
      this.pushEntryTarget({ entry, holder: view, output, seen, address: view });
    }
  }

  /** Resolve one entry of a refinement chain and push its target;
   * an entry with no concrete target is a typed diagnostic. */
  private pushEntryTarget({ entry, holder, output, seen, address }: { entry: RawValue; holder: Address; output: Address[]; seen: Set<string>; address: Address }): void {
    const resolved = this.resolveEntry({ entry, holder });
    if (resolved === null) return;
    const normalized = this.normalizeTarget(resolved.designated);
    if (normalized === null) {
      this.recordDiagnostic({
        kind: "entry-ignored",
        address,
        fact: fact({ code: "no-concrete-target" }),
      });
      return;
    }
    this.pushTarget({ address: normalized, view: resolved.view, output, seen });
  }

  // ---- designation resolution (specification section 4) ------------------

  /** Resolve one refinement entry against a holder address. A layer
   * reference designates the layer root; a path reference resolves
   * against the holder and must reach an address - a scalar leaves
   * the entry without an object (ignored, recorded). Anything else
   * is not a designation. */
  resolveEntry({ entry, holder }: { entry: RawValue; holder: Address }): ResolvedEntry | null {
    if (entry instanceof LayerReference) {
      const root: Address = [entry.layer, []];
      return { designated: root, view: root };
    }
    if (entry instanceof PathReference) {
      const referenceText = entry.anchor + "::" + entry.path.join("/");
      const resolution = this.resolveReference({ reference: entry, holder });
      if (resolution === null) {
        this.recordDiagnostic({
          kind: "entry-ignored",
          address: holder,
          fact: fact({ code: "reference-not-found", parameters: { reference: referenceText } }),
        });
        return null;
      }
      if ("address" in resolution) {
        return { designated: resolution.address, view: resolution.address };
      }
      this.recordDiagnostic({
        kind: "entry-ignored",
        address: holder,
        fact: fact({ code: "reference-scalar", parameters: { reference: referenceText } }),
      });
      return null;
    }
    this.recordDiagnostic({
      kind: "entry-ignored",
      address: holder,
      fact: fact({ code: "entry-not-designating", parameters: { entry: JSON.stringify(entry) } }),
    });
    return null;
  }

  /** The anchor search: the reference resolves against the holder's
   * prefixes, longest first; a root anchor is a layer name - the
   * current view when the layer is in the reading chain, a foreign
   * layer otherwise; a deep anchor re-roots the reference in the
   * reading layer. The path then reads key by key: an interrupted
   * path fails totally, a view jumps the position (late binding,
   * obligation O6), a scalar ends the resolution. */
  resolveReference({
    reference,
    holder,
  }: {
    reference: PathReference;
    holder: Address;
  }): Resolution {
    const [holderLayer, holderPath] = holder;
    for (let prefixLength = holderPath.length; prefixLength >= 0; prefixLength--) {
      const prefix = holderPath.slice(0, prefixLength);
      if (!this.anchorsAt({ layer: holderLayer, path: prefix }).includes(reference.anchor)) {
        continue;
      }
      let position: Address;
      if (prefixLength === 0) {
        // Root anchor: a layer name.
        const chainLayers = this.closure({ layer: holderLayer, path: [] }).map((address) => address[0]);
        position = chainLayers.includes(reference.anchor)
          ? [holderLayer, []]
          : [reference.anchor, []];
      } else {
        position = [holderLayer, prefix];
      }
      for (const segment of reference.path) {
        const value = this.read({ layer: position[0], path: position[1], key: segment });
        if (value === null) return null; // interrupted path
        if (value instanceof AddressView) position = [value.layer, value.path];
        else return { value }; // a scalar ends the path
      }
      return { address: position };
    }
    return null;
  }

  // ---- first-wins reading (specification section 6) -----------------------

  /** Read a key at an address: walks the closure from the most
   * specific source to the most generic; the first source that
   * provides decides (first-wins). A dictionary opens a
   * sub-address view in the READING layer; a layer reference opens
   * the layer root; a path reference resolves against the reading
   * address; a scalar is the answer. A key set to null is
   * transparent: declared, silent, the read continues. The scan,
   * when given, receives the observable statuses in walk order. */
  read({
    layer,
    path,
    key,
    scan,
  }: {
    layer: LayerName;
    path: LayerPath;
    key: string;
    scan?: ReadObservation[];
  }): RawValue | AddressView {
    for (const [sourceLayer, sourcePath] of this.closure({ layer, path })) {
      const node = this.raw({ layer: sourceLayer, path: sourcePath });
      if (node !== null && key in node) {
        const raw = node[key];
        if (raw !== null && raw !== undefined) {
          scan?.push({ source: [sourceLayer, sourcePath], status: "provides", raw });
          return this.valueOf({ layer, path, key, raw });
        }
      }
      const status: ReadStatus = node !== null && key in node ? "transparent" : "absent";
      scan?.push({ source: [sourceLayer, sourcePath], status, raw: null });
    }
    return null;
  }

  /** Turn a provided raw value into the read's answer. */
  private valueOf({
    layer,
    path,
    key,
    raw,
  }: {
    layer: LayerName;
    path: LayerPath;
    key: string;
    raw: RawValue;
  }): RawValue | AddressView {
    if (isDictionary(raw)) return new AddressView({ layer, path: [...path, asPathSegment(key)] });
    if (raw instanceof LayerReference) return new AddressView({ layer: raw.layer, path: [] });
    if (raw instanceof PathReference) {
      const resolution = this.resolveReference({ reference: raw, holder: [layer, path] });
      if (resolution === null) return null;
      if ("address" in resolution) return new AddressView({ layer: resolution.address[0], path: resolution.address[1] });
      return resolution.value;
    }
    return raw;
  }

  /** The member keys of an address, in closure order, first-wins:
   * the special keys never surface (specification section 1). */
  keys({ layer, path }: { layer: LayerName; path: LayerPath }): string[] {
    const collected: string[] = [];
    const seen = new Set<string>();
    for (const [sourceLayer, sourcePath] of this.closure({ layer, path })) {
      const node = this.raw({ layer: sourceLayer, path: sourcePath });
      if (isDictionary(node)) {
        for (const key of Object.keys(node)) {
          if (!(SPECIAL_KEYS as readonly string[]).includes(key) && !seen.has(key)) {
            seen.add(key);
            collected.push(key);
          }
        }
      }
    }
    return collected;
  }

  // ---- the memo journal and invalidation (specification section 10) ------

  /** The write protocol. An addition declares the added path (zero
   * invalidation: nothing memoized consulted it); a removal or a
   * restructure declares the parent; a value write declares the
   * written node. The declared path is an exact-prefix event: it
   * invalidates exactly the entries whose computation read under
   * it. */
  touch({ layer, path = [] }: { layer: LayerName; path?: LayerPath }): void {
    this.journal.push(eventKey({ layer, path }));
    // Purge: events older than the oldest memo entry can never
    // invalidate anyone anymore.
    if (this.memo.size > 0) {
      let oldestGeneration = Infinity;
      for (const entry of this.memo.values()) {
        if (entry.generation < oldestGeneration) oldestGeneration = entry.generation;
      }
      if (oldestGeneration > this.journalBase) {
        const purged = oldestGeneration - this.journalBase;
        this.journal.splice(0, purged);
        this.journalBase += purged;
      }
    }
  }

  /** An entry is valid iff no event posterior to its computation
   * covers one of its dependencies. The O(1) fast path: an entry
   * computed after the last event is always valid. An entry that
   * survives the check re-stamps its generation - the events it
   * verified against cannot cover it anymore. */
  private isMemoEntryValid(entry: ClosureMemoEntry): boolean {
    const eventCount = this.journal.length + this.journalBase;
    if (entry.generation === eventCount) return true;
    for (let index = Math.max(entry.generation, this.journalBase); index < eventCount; index++) {
      const event = this.journal[index - this.journalBase];
      if (event === undefined) continue;
      for (const dependency of entry.dependencies) {
        if (eventCoversDependency({ event, dependency })) return false;
      }
    }
    entry.generation = eventCount;
    return true;
  }

  /** The number of memoized closures. */
  memoSize(): number {
    return this.memo.size;
  }

  /** The memoized closures whose dependencies are covered by a
   * posterior event - invalidated, recomputed on the next read. */
  staleMemoKeys(): string[] {
    const keys: string[] = [];
    for (const [key, entry] of this.memo) {
      if (!this.isMemoEntryValid(entry)) keys.push(key);
    }
    return keys;
  }

  // ---- the diagnostics channel -------------------------------------------

  /** Record one ignored event, deduplicated by (kind, address,
   * fact), deterministic order. The kernel records, it does not
   * judge. Public: the checks pass (rebuild item 15) records the
   * events of its own walk on the same channel - one journal, one
   * reader. */
  recordDiagnostic({
    kind,
    address,
    fact,
  }: {
    kind: SpaceDiagnostic["kind"];
    address: Address;
    fact: MessageFact;
  }): void {
    const factKey = fact.code + KEY_SEPARATOR + (fact.parameters === undefined ? "" : encodeKeySegment(JSON.stringify(fact.parameters)));
    const deduplicationKey = flatAddressKey({ layer: address[0], path: address[1] }) + KEY_SEPARATOR + factKey;
    if (this.seenDiagnostics.has(deduplicationKey)) return;
    this.seenDiagnostics.add(deduplicationKey);
    this.diagnostics.push({ kind, address: [address[0], [...address[1]]], fact });
  }

  /** The frame on top of the stack, if any. */
  private currentFrame(): ClosureFrame | undefined {
    const topKey = this.frameStack[this.frameStack.length - 1];
    return topKey === undefined ? undefined : this.frames.get(topKey);
  }
}

/** Build a space from the compiled layer trees of the language (the
 * compiler emits the exact raw shape the kernel reads). The layer
 * names are branded here once: this is the parse boundary of the
 * space (rebuild plan item 13). */
export function makeSpace(options: { readonly trees: Record<string, RawTree> }): Space {
  const layers: Record<string, RawTree> = {};
  for (const name of Object.keys(options.trees)) {
    const tree = options.trees[name];
    if (tree !== undefined) layers[asLayerName(name)] = tree;
  }
  return new Space(layers);
}