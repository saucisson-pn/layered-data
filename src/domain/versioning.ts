// The assembly policing of the versioning policy (issue 34,
// ADR-0108 draft rules 3 to 5; original issues #150 to #152 over the
// original ADR-0116): the closure walks that carry a reference's
// pinned major, the diamond rule, the major-graph acyclicity, the
// dump measurement and the drift verdict's data.
//
//   - Rule 3, the diamond rule: the transitive closure of an
//     assembly contains at most ONE major per formalism name. A
//     diamond with divergent majors (A refines @x/f@1, B refines
//     @x/f@2, C refines both) is a version conflict - the key space
//     is global, there is no per-module isolation (Maven's
//     dependency-convergence rule). Minor divergence within one
//     major never conflicts, and an unpinned reference never
//     conflicts: the bare name rides the major boundary.
//   - Rule 5, acyclicity on majors: the graph of majors - one node
//     per name and pinned major, edges the `refines` pins - must be
//     acyclic; a plain LRef cycle is the unpinned instance of the
//     same graph, so the one detector refuses both.
//   - Rule 4, drift: every frozen version records the fingerprint of
//     its certified dump; an assembly whose measured fingerprint for
//     a dependency diverges from the certified one has drifted - a
//     behavior change surfaced, never silent.
//
// The module is pure: no clock, no store, no randomness - the
// fingerprints below are change detectors, not security primitives.
// The staging protocol (server/services/staging.ts) maps these
// facts to its refusal verdicts at the desugaring gate; the freeze
// (issue 36) is the only writer of the records whose fingerprints
// travel here.

import { LayerReference, PathReference, isDictionary } from "./addresses.ts";
import type { RawTree, RawValue } from "./addresses.ts";
import { asLayerName } from "./identifiers.ts";
import type { LayerName } from "./identifiers.ts";
import { asFormalismName } from "./formalismNames.ts";
import type { FormalismName } from "./formalismNames.ts";
import type { Space } from "./space.ts";
import { REFINES_KEY } from "./specialKeys.ts";

/** The FNV-1a 64-bit constants of the dump fingerprint (ADR-0108 draft rule 4): the offset basis, the prime, the mask, and the hex width of the rendered digest. */
const FNV1A_OFFSET_BASIS = 0xcbf29ce484222325n;
const FNV1A_PRIME = 0x100000001b3n;
const FNV1A_64_MASK = 0xffffffffffffffffn;
const FINGERPRINT_HEX_WIDTH = 16;

/** The label of one closure node, the way the grammar writes it:
 * the bare name, or the name with its pinned major (`@x/f@2`). */
export function closureNodeLabel(options: { name: string; major: number | null }): string {
  const { name, major } = options;
  return major === null ? name : `${name}@${major}`;
}

/** The root LRef entries of one layer, in declared order; a layer
 * absent from the space or without a refines list refines nothing. */
function refinementsOf(options: { space: Space; layer: string }): readonly LayerReference[] {
  const root = options.space.layers[options.layer];
  if (root === undefined || !isDictionary(root)) return [];
  const entries = root[REFINES_KEY];
  if (!Array.isArray(entries)) return [];
  return entries.filter((entry): entry is LayerReference => entry instanceof LayerReference);
}

/** One entry of the transitive LRef closure of a layer: the target
 * name, the pinned major the reference carried (null for a bare
 * reference), and the path of labels that brought it in - the chain
 * from the root layer down to this entry, the diamond path the
 * conflict diagnostic displays (original issue #154). */
export interface ClosurePathEntry {
  readonly name: LayerName;
  readonly major: number | null;
  readonly path: readonly string[];
}

/** Fields of layerClosurePaths. */
export interface LayerClosurePathsOptions {
  readonly space: Space;
  readonly layer: LayerName;
}

/**
 * The transitive LRef closure of one layer, each entry carrying the
 * label path that brought it in. The walk deduplicates on the
 * (name, major) pair - a name reached twice through the same pin is
 * one node, and a bare reference to a name also reached pinned is a
 * second node (the pair differs); the pinned entries alone can
 * conflict, so the walk keeps both and the conflict detector judges.
 */
export function layerClosurePaths(options: LayerClosurePathsOptions): readonly ClosurePathEntry[] {
  const { space, layer } = options;
  const seen = new Set<string>();
  const result: ClosurePathEntry[] = [];
  const visit = (name: LayerName, major: number | null, path: readonly string[]): void => {
    const key = `${name}@${String(major)}`;
    if (seen.has(key)) return;
    seen.add(key);
    result.push({ name, major, path });
    for (const entry of refinementsOf({ space, layer: name })) {
      const label = closureNodeLabel({ name: entry.layer, major: entry.major });
      visit(entry.layer, entry.major, [...path, label]);
    }
  };
  visit(layer, null, [layer]);
  return result;
}

/** One diamond conflict inside the closure of one layer: the
 * formalism with divergent majors, the majors in ascending order,
 * and the label paths that brought the pinned entries in - one path
 * per divergent branch, the two sides of the diamond. */
export interface ClosureConflict {
  readonly formalism: FormalismName;
  readonly majors: readonly number[];
  readonly paths: readonly (readonly string[])[];
}

/** Fields of conflictPathsInClosure. */
export interface ConflictPathsInClosureOptions {
  readonly space: Space;
  readonly layer: LayerName;
}

/**
 * The divergent-major diamonds of the closure of one layer
 * (ADR-0108 draft rule 3): every formalism name reached with more
 * than one distinct pinned major is a conflict. An unpinned (null)
 * reference never conflicts - the bare name resolves to the latest
 * frozen version of the latest major, and minor divergence within
 * one major is invisible here (the pins agree on the major).
 */
export function conflictPathsInClosure(options: ConflictPathsInClosureOptions): readonly ClosureConflict[] {
  const closure = layerClosurePaths({ space: options.space, layer: options.layer });
  const byName = new Map<string, { majors: Set<number>; paths: string[][] }>();
  for (const entry of closure) {
    if (entry.major === null) continue;
    const bucket = byName.get(entry.name) ?? { majors: new Set<number>(), paths: [] };
    bucket.majors.add(entry.major);
    bucket.paths.push([...entry.path]);
    byName.set(entry.name, bucket);
  }
  const conflicts: ClosureConflict[] = [];
  for (const [name, bucket] of byName) {
    if (bucket.majors.size > 1) {
      conflicts.push({
        formalism: asFormalismName(name),
        majors: [...bucket.majors].sort((first, second) => first - second),
        paths: bucket.paths,
      });
    }
  }
  return conflicts;
}

/** Fields of detectVersionConflicts. */
export interface DetectVersionConflictsOptions {
  readonly space: Space;
}

/**
 * The divergent-major diamonds of a whole assembly: the closure of
 * every layer is walked, and a conflict met through several hosts is
 * reported once (the formalism and its majors identify it; the paths
 * kept are those of the first host that met it, in the layers'
 * insertion order).
 */
export function detectVersionConflicts(options: DetectVersionConflictsOptions): readonly ClosureConflict[] {
  const conflicts: ClosureConflict[] = [];
  const seen = new Set<string>();
  for (const layerName of Object.keys(options.space.layers)) {
    for (const conflict of conflictPathsInClosure({ space: options.space, layer: asLayerName(layerName) })) {
      const key = `${conflict.formalism}:${conflict.majors.join(",")}`;
      if (!seen.has(key)) {
        seen.add(key);
        conflicts.push(conflict);
      }
    }
  }
  return conflicts;
}

/** One cycle of the major graph: the label chain of the cycle, in
 * walk order, the first node repeated at the end - `a -> b@2 -> a`
 * reads in the writing. */
export interface MajorCycle {
  readonly path: readonly string[];
}

/** Fields of closureMajorCycles. */
export interface ClosureMajorCyclesOptions {
  readonly space: Space;
  readonly layer: LayerName;
}

/**
 * The cycles of the major graph reachable from one layer
 * (ADR-0108 draft rule 5): the nodes are (name, major) pairs - a
 * name reached bare and pinned is two nodes, the pins are the
 * relevant part - and the edges are the root LRefs. A cycle is
 * reported once, whatever node the walk entered it by; a plain LRef
 * cycle (both references unpinned) is the same graph's null-pin
 * instance and is caught by the same walk.
 */
export function closureMajorCycles(options: ClosureMajorCyclesOptions): readonly MajorCycle[] {
  const { space, layer } = options;
  const cycles: MajorCycle[] = [];
  const reported = new Set<string>();
  const finished = new Set<string>();
  const stack: Array<{ name: string; major: number | null }> = [];
  const onStack = new Set<string>();
  const visit = (name: string, major: number | null): void => {
    const key = `${name}@${String(major)}`;
    if (onStack.has(key)) {
      const startIndex = stack.findIndex((node) => node.name === name && node.major === major);
      const walked = stack.slice(startIndex).map((node) => closureNodeLabel({ name: node.name, major: node.major }));
      const path = [...walked, closureNodeLabel({ name, major })];
      const rendered = path.join(" -> ");
      if (!reported.has(rendered)) {
        reported.add(rendered);
        cycles.push({ path });
      }
      return;
    }
    if (finished.has(key)) return;
    finished.add(key);
    onStack.add(key);
    stack.push({ name, major });
    for (const entry of refinementsOf({ space, layer: name })) {
      visit(entry.layer, entry.major);
    }
    stack.pop();
    onStack.delete(key);
  };
  visit(layer, null);
  return cycles;
}

/** Fields of canonicalDumpOf. */
export interface CanonicalDumpOptions {
  readonly tree: RawTree;
}

/** Renders one raw value the way the grammar could write it: a
 * reference as its pinned or bare label, a list in order (the order
 * is semantic - a reordered refines list displaces a first
 * provider), a tree through the dump itself, a scalar as JSON. */
function dumpValue(value: RawValue): string {
  if (value instanceof PathReference) {
    return `${closureNodeLabel({ name: `@${value.anchor}/${value.path.join("/")}`, major: value.major })}`;
  }
  if (value instanceof LayerReference) {
    return closureNodeLabel({ name: `@${value.layer}`, major: value.major });
  }
  if (Array.isArray(value)) {
    return `[${value.map(dumpValue).join(",")}]`;
  }
  if (isDictionary(value)) {
    return dumpTree(value);
  }
  return JSON.stringify(value);
}

/** Renders one raw tree: the keys in insertion order (the
 * declaration order is semantic, the classifier reads it), every
 * key quoted so no key can collide with a value. */
function dumpTree(tree: RawTree): string {
  const entries = Object.entries(tree).map(([key, value]) => `${JSON.stringify(key)}:${dumpValue(value)}`);
  return `{${entries.join(",")}}`;
}

/**
 * The canonical dump of one raw tree: the deterministic serialization
 * the fingerprint measures (ADR-0108 draft rule 4). Identical trees
 * dump identically; a displaced key, a reordered list or a changed
 * scalar dumps differently - the dump is the behavior the
 * certification pinned.
 */
export function canonicalDumpOf(options: CanonicalDumpOptions): string {
  return dumpTree(options.tree);
}

/** Fields of dumpFingerprintOf. */
export interface DumpFingerprintOptions {
  readonly tree: RawTree;
}

/**
 * The fingerprint of one raw tree's canonical dump: the FNV-1a hash
 * over the dump string, a 64-bit hexadecimal literal. The
 * fingerprint is a change detector, never a security primitive; it
 * is computed in the domain on purpose - the freeze (issue 36)
 * stamps it into the version record and the assembly compares it,
 * and neither may depend on the host's crypto.
 */
export function dumpFingerprintOf(options: DumpFingerprintOptions): string {
  const dump = canonicalDumpOf({ tree: options.tree });
  let hash = FNV1A_OFFSET_BASIS;
  for (let index = 0; index < dump.length; index++) {
    hash ^= BigInt(dump.charCodeAt(index));
    hash = (hash * FNV1A_PRIME) & FNV1A_64_MASK;
  }
  return hash.toString(16).padStart(FINGERPRINT_HEX_WIDTH, "0");
}

/** Fields of measuredFingerprintsOf. */
export interface MeasuredFingerprintsOptions {
  readonly space: Space;
  /** The layer names to measure, in the caller's order; a name absent from the assembly measures nothing. */
  readonly layers: readonly LayerName[];
}

/**
 * The measured fingerprints of an assembly: one fingerprint per
 * named layer's tree, the dump the assembly itself reads - the
 * comparison base of the drift policing. The host's own tree can be
 * measured alongside its dependencies; the certified map alone
 * decides what is compared.
 */
export function measuredFingerprintsOf(options: MeasuredFingerprintsOptions): Readonly<Record<string, string>> {
  const measured: Record<string, string> = {};
  for (const name of options.layers) {
    const tree = options.space.layers[name];
    if (tree !== undefined) {
      measured[name] = dumpFingerprintOf({ tree });
    }
  }
  return measured;
}

/** One detected drift: the host assembly whose measured dump moved,
 * the dependency whose certified fingerprint no longer matches, and
 * both fingerprints - the evidence of the behavior change. */
export interface Drift {
  readonly assembly: LayerName;
  readonly dependency: FormalismName;
  readonly previousFingerprint: string;
  readonly currentFingerprint: string;
}

/** Fields of detectDrift. */
export interface DetectDriftOptions {
  /** The certified fingerprints, as the host's certification recorded them: dependency name to fingerprint. */
  readonly certified: Readonly<Record<string, string>>;
  /** The fingerprints the assembly now measures, dependency name to fingerprint. */
  readonly measured: Readonly<Record<string, string>>;
  /** The host assembly the comparison is run for; it names the drift. */
  readonly assembly: LayerName;
}

/**
 * Drift policing (ADR-0108 draft rule 4): every certified
 * fingerprint is compared with the measured one; a divergence is a
 * drift - the minor lift of a dependency changed the host's
 * measured dump (a namespace collision can displace a first
 * provider), and the change is surfaced, never silent. A dependency
 * the assembly no longer measures drifts nothing (it is gone, not
 * changed); a dependency never certified drifts nothing (nothing was
 * pinned against it).
 */
export function detectDrift(options: DetectDriftOptions): readonly Drift[] {
  const drifts: Drift[] = [];
  for (const [dependency, previousFingerprint] of Object.entries(options.certified)) {
    const currentFingerprint = options.measured[dependency];
    if (currentFingerprint !== undefined && currentFingerprint !== previousFingerprint) {
      drifts.push({ assembly: options.assembly, dependency: asFormalismName(dependency), previousFingerprint, currentFingerprint });
    }
  }
  return drifts;
}
