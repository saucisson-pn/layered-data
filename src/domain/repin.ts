// The re-pin harness (the re-pin item of the versioning milestone,
// the diamond rule of the versioning ADR draft; the original's
// re-pin-harness issue over the original's versioning ADR):
// quantify, PER DEPENDENT, the observational impact of changing a
// pinned major - not just the diff between two versions of a
// dependency (the classifier's job), but what the re-pin does to
// every assembly that depends on it. This module's comments carry
// no digits on purpose, the classifier module's precedent: the
// mutation gate refuses an equivalent survivor, and a digit inside
// a comment is erased at run time.
//
// The observation of a dependent is measured, never asserted: the
// first-wins read of every member key at every address of its
// assembly, the same observation the workshop panels display. A
// re-pin whose observation is line-identical is observationally
// inert - the certification behind the one-click re-pin suggestions
// the workshop UI renders once it exists. The pin labels alone never
// count as an observation: the hierarchy keys never surface in a
// member-key read, and a reference value is observed as its resolved
// target; what can change the observation is the tree the new major
// resolves to, which the caller supplies - the version records hold
// it, and the domain is pure. The module is total and pure: no
// clock, no store, no randomness, and the measured space is never
// mutated by the measurement.

import { AddressView, LayerReference, PathReference, isDictionary } from "./addresses.ts";
import type { RawTree, RawValue } from "./addresses.ts";
import type { LayerName } from "./identifiers.ts";
import { asLayerName, asLayerPath } from "./identifiers.ts";
import { Space } from "./space.ts";
import { canonicalDumpOf, closureNodeLabel, layerClosurePaths } from "./versioning.ts";
import type { ClosurePathEntry } from "./versioning.ts";

// ---- the re-pinned space ---------------------------------------------------

/** Fields of repinSpace. */
export interface RepinSpaceOptions {
  readonly space: Space;
  readonly formalism: LayerName;
  readonly targetMajor: number;
}

/** Fields of repinValue. */
interface RepinValueOptions {
  readonly value: RawValue;
  readonly formalism: string;
  readonly targetMajor: number;
}

/**
 * Rewrites one raw value with every reference to the formalism
 * re-pinned to the target major - layer references and path anchors
 * alike, a bare reference included (it becomes a pin). Other values
 * pass through untouched; dictionaries and lists are copied along
 * the rewritten walk, never mutated in place.
 */
function repinValue(options: RepinValueOptions): RawValue {
  const { value, formalism, targetMajor } = options;
  if (value instanceof LayerReference) {
    return value.layer === formalism
      ? new LayerReference({ layer: value.layer, major: targetMajor })
      : value;
  }
  if (value instanceof PathReference) {
    return value.anchor === formalism
      ? new PathReference({ anchor: value.anchor, path: value.path, major: targetMajor })
      : value;
  }
  if (isDictionary(value)) {
    const copy: RawTree = {};
    for (const [key, entry] of Object.entries(value)) {
      copy[key] = repinValue({ value: entry, formalism, targetMajor });
    }
    return copy;
  }
  if (Array.isArray(value)) {
    return value.map((entry) => repinValue({ value: entry, formalism, targetMajor }));
  }
  return value;
}

/**
 * A copy of the space with every reference to the formalism
 * re-pinned to the target major - the hypothetical assembly the
 * re-pin would produce. The original space is never mutated: its
 * trees are read, never written, and the copy carries new values
 * along every rewritten path.
 */
export function repinSpace(options: RepinSpaceOptions): Space {
  const layers: Record<string, RawTree> = {};
  for (const [name, tree] of Object.entries(options.space.layers)) {
    // Justification: repinValue maps trees to trees; the root of a layer is a raw tree by the space's own contract.
    layers[name] = repinValue({ value: tree, formalism: options.formalism, targetMajor: options.targetMajor }) as RawTree;
  }
  return new Space(layers);
}

// ---- the dependents -------------------------------------------------------

/** Fields of dependentsOf. */
export interface DependentsOfOptions {
  readonly space: Space;
  readonly formalism: LayerName;
  readonly fromMajor: number;
}

/**
 * The dependents of a formalism pinned at the given major: every
 * layer whose closure carries the formalism at that major, sorted by
 * name. A layer that references the formalism bare is not a
 * dependent of the pin - the bare name rides the major boundary and
 * no pin of it can move.
 */
export function dependentsOf(options: DependentsOfOptions): readonly LayerName[] {
  const dependents: LayerName[] = [];
  for (const layerName of Object.keys(options.space.layers)) {
    const closure = layerClosurePaths({ space: options.space, layer: asLayerName(layerName) });
    if (closure.some((entry) => entry.name === options.formalism && entry.major === options.fromMajor)) {
      dependents.push(asLayerName(layerName));
    }
  }
  return dependents.sort();
}

// ---- the observed assembly ------------------------------------------------

/** Fields of observedLinesOf. */
export interface ObservedLinesOptions {
  readonly space: Space;
  readonly layer: LayerName;
}

/** Fields of observedValueOf. */
interface ObservedValueOptions {
  readonly value: RawValue | AddressView;
}

/**
 * Renders one observed value the way the measurement serializes it:
 * a view as its resolved target address, a reference as the label
 * the grammar could write (a reference nested in a list is data,
 * and its pin is part of that data), a tree through the canonical
 * dump, a scalar as JSON. Identical observations serialize
 * identically; the rendering is injective, so no two distinct
 * observations can collide into one line.
 */
function observedValueOf(options: ObservedValueOptions): string {
  const { value } = options;
  if (value instanceof AddressView) {
    const segments = value.path.join("/");
    return segments === "" ? `@${value.layer}` : `@${value.layer}/${segments}`;
  }
  if (value instanceof LayerReference) {
    return `@${closureNodeLabel({ name: value.layer, major: value.major })}`;
  }
  if (value instanceof PathReference) {
    return `@${closureNodeLabel({ name: `${value.anchor}/${value.path.join("/")}`, major: value.major })}`;
  }
  if (Array.isArray(value)) {
    return `[${value.map((entry) => observedValueOf({ value: entry })).join(",")}]`;
  }
  if (isDictionary(value)) {
    return canonicalDumpOf({ tree: value });
  }
  if (value === null) {
    return `null`;
  }
  return JSON.stringify(value);
}

/**
 * The observed assembly of one layer: for every layer of its
 * transitive closure (itself first, in walk order, each layer walked
 * once whatever pins brought it in - the observation is the effective
 * state, and a diamond's two pinned nodes address one and the same
 * layer), every dictionary address of that layer's tree, every
 * member key read first-wins - one serialized line per observation,
 * the effective state the workshop displays. The hierarchy never
 * surfaces (the member keys never include the special keys), so a
 * re-pinned label alone cannot move a line; the observation changes
 * exactly when the resolved content changes.
 */
export function observedLinesOf(options: ObservedLinesOptions): readonly string[] {
  const lines: string[] = [];
  const closure = layerClosurePaths({ space: options.space, layer: options.layer });
  const walked = new Set<string>();
  for (const entry of closure) {
    if (walked.has(entry.name)) {
      continue;
    }
    walked.add(entry.name);
    const layer = asLayerName(entry.name);
    const tree = options.space.layers[entry.name];
    if (tree === undefined) {
      continue;
    }
    const walk = (node: RawTree, segments: readonly string[]): void => {
      const path = asLayerPath(segments);
      for (const key of options.space.keys({ layer, path })) {
        const value = options.space.read({ layer, path, key });
        const rendered = observedValueOf({ value });
        lines.push(`${JSON.stringify(entry.name)}!${segments.map((segment) => JSON.stringify(segment)).join("/")}!${JSON.stringify(key)}!${rendered}`);
      }
      for (const key of Object.keys(node)) {
        const child = node[key];
        if (isDictionary(child)) {
          walk(child, [...segments, key]);
        }
      }
    };
    walk(tree, []);
  }
  return lines;
}

// ---- the impact measurement ------------------------------------------------

/** The measured impact of one re-pin on one dependent layer: the
 * pins the re-pin displaced, the observation lines the re-pin
 * changed, and the inertness verdict - a re-pin with no changed line
 * is observationally inert, the certification a suggestion needs. */
export interface RepinImpact {
  readonly dependent: LayerName;
  readonly formalism: LayerName;
  readonly fromMajor: number;
  readonly toMajor: number;
  readonly changedPins: number;
  readonly changedReads: number;
  readonly inert: boolean;
}

/** Fields of measureRepinImpact. */
export interface MeasureRepinImpactOptions {
  readonly space: Space;
  readonly formalism: LayerName;
  readonly fromMajor: number;
  readonly toMajor: number;
  /** The tree the target major resolves to; when absent, the measured
   * trees are unchanged and only the pin labels move - the pure label
   * move, measured inert unless the caller says otherwise. */
  readonly targetTree?: RawTree;
}

/** Fields of lineDifferenceSize. */
interface LineDifferenceSizeOptions {
  readonly before: readonly string[];
  readonly after: readonly string[];
}

/**
 * The size of the difference between two line multisets: lines the
 * before side holds beyond the after side, plus lines the after side
 * holds beyond the before side - additions and removals counted
 * together, duplicate lines counted per occurrence.
 */
function lineDifferenceSize(options: LineDifferenceSizeOptions): number {
  const counts = new Map<string, number>();
  for (const line of options.before) {
    counts.set(line, (counts.get(line) ?? 0) + 1);
  }
  for (const line of options.after) {
    counts.set(line, (counts.get(line) ?? 0) - 1);
  }
  let difference = 0;
  for (const count of counts.values()) {
    difference += Math.abs(count);
  }
  return difference;
}

/** Fields of displacedPinsOf. */
interface DisplacedPinsOfOptions {
  readonly closure: readonly ClosurePathEntry[];
  readonly formalism: LayerName;
  readonly fromMajor: number;
}

/** The pins of the formalism at the old major in the before-closure: what the re-pin displaces. */
function displacedPinsOf(options: DisplacedPinsOfOptions): number {
  let displaced = 0;
  for (const entry of options.closure) {
    if (entry.name === options.formalism && entry.major === options.fromMajor) displaced += 1;
  }
  return displaced;
}

/**
 * Measures the impact of re-pinning the formalism from one major to
 * another on every dependent, one row per dependent: the displaced
 * pins, the changed observation lines, and the inertness verdict.
 * The after-assembly is the re-pinned copy with the target major's
 * tree substituted when the caller supplies it; the original space
 * is never mutated, and a dependent's observation is measured on
 * both assemblies with the same walk.
 */
export function measureRepinImpact(options: MeasureRepinImpactOptions): readonly RepinImpact[] {
  const repinned = repinSpace({ space: options.space, formalism: options.formalism, targetMajor: options.toMajor });
  const afterLayers: Record<string, RawTree> = { ...repinned.layers };
  const targetTree = options.targetTree;
  if (targetTree !== undefined) {
    afterLayers[options.formalism] = targetTree;
  }
  const after = new Space(afterLayers);
  const impacts: RepinImpact[] = [];
  for (const dependent of dependentsOf({ space: options.space, formalism: options.formalism, fromMajor: options.fromMajor })) {
    const layer = dependent;
    const beforeClosure = layerClosurePaths({ space: options.space, layer });
    const afterClosure = layerClosurePaths({ space: after, layer });
    const moved = afterClosure.some((entry) => entry.name === options.formalism && entry.major === options.toMajor);
    const changedPins = options.fromMajor !== options.toMajor && moved
      ? displacedPinsOf({ closure: beforeClosure, formalism: options.formalism, fromMajor: options.fromMajor })
      : 0;
    const changedReads = lineDifferenceSize({
      before: observedLinesOf({ space: options.space, layer }),
      after: observedLinesOf({ space: after, layer }),
    });
    impacts.push({
      dependent,
      formalism: options.formalism,
      fromMajor: options.fromMajor,
      toMajor: options.toMajor,
      changedPins,
      changedReads,
      inert: changedReads === 0,
    });
  }
  return impacts;
}
