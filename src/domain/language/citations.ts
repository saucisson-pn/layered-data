// The .ld language: citations.
//
// A CITING layer cites its template: five citations in a collection,
// one UNION EQUATION per container (its refines cites the windows:
// the philosophers, philosopherN, the container). The expansion is
// the reader of these equations: each cited window is expanded - the
// members of the template land QUALIFIED (philo1.think1...), each
// generated member refines the cited member BY ITS PATH (the data
// stays in the template; marking, identifier and types descend by
// closure) and the internal references of the cited member land
// anchored on the citing layer, designated key qualified - the
// generated arc points into the citing layer, never into the
// template. Every generated key is declared: the shadow confrontation
// recognizes it as an act of the language, not as an execution
// event.
//
// Idempotent: the equation is consumed (the reference leaves the
// list), and the generated members are marked so the expansion never
// replays on them - the reader never sees the same window twice.

import { asLayerName, asLayerPath, asPathSegment, type LayerName } from "../identifiers.ts";
import {
  LayerReference,
  PathReference,
  type RawTree,
  type RawValue,
  isDictionary,
} from "../addresses.ts";
import { SPECIAL_KEYS, NOTE_KEY_PREFIX, GUARD_KEY_PREFIX } from "../specialKeys.ts";
import type { Declaration } from "./compiler.ts";

/** The expansion never loops forever: the number of passes is bounded,
 * a remaining equation after the bound is a verdict of the validation
 * layer, not a silence here. */
const EXPANSION_PASS_LIMIT = 8;

/** The sentinel cut index when no citation crossing is found. */
const NO_CROSSING = -1;

/** The persistent mark set on every generated member: the expansion
 * never replays on a marked node, within one call and across calls
 * alike (idempotence). Non-enumerable, so the mark never leaks into
 * the serialized trees. */
const GENERATED_NODE_MARK: unique symbol = Symbol("generated-node");

/** A raw tree that carries the generated-node mark. */
interface MarkedRawTree extends RawTree {
  readonly [GENERATED_NODE_MARK]?: true;
}

/** A citation: a dictionary whose refines is a single layer reference,
 * with the identifier posed - the cited piece is the window designated
 * by the path that follows. Returns the template layer name, or null
 * when the node is not a citation. */
const citationTemplateOf = (node: unknown): LayerName | null => {
  if (!isDictionary(node) || !Array.isArray(node.refines)) return null;
  const refinements = node.refines;
  if (refinements.length !== 1 || !(refinements[0] instanceof LayerReference)) return null;
  return node.identifier !== null && node.identifier !== undefined
    ? refinements[0].layer
    : null;
};

/** Find where a reference path crosses a citation: returns the
 * citation key, template layer, and cut index, or null. */
function findCitationCrossing({
  entry,
  layerTrees,
}: {
  entry: PathReference;
  layerTrees: Record<string, RawTree>;
}): { citationKey: string; template: LayerName; cut: number } | null {
  let citationKey = "";
  let template: LayerName | null = null;
  let cut = NO_CROSSING;
  let current: RawValue | undefined = layerTrees[entry.anchor];
  for (const [index, segment] of entry.path.entries()) {
    if (!isDictionary(current)) break;
    current = current[segment];
    if (current === undefined) break;
    if (index + 1 < entry.path.length) {
      const templateOfTraversal = citationTemplateOf(current);
      if (templateOfTraversal !== null) {
        citationKey = segment;
        template = templateOfTraversal;
        cut = index;
        break;
      }
    }
  }
  if (template === null || cut === NO_CROSSING) return null;
  return { citationKey, template, cut };
}

/** Resolve the window designated by the path after the cut. */
function resolveWindow({
  layerTrees,
  template,
  windowPath,
}: {
  layerTrees: Record<string, RawTree>;
  template: LayerName;
  windowPath: readonly string[];
}): RawValue | undefined {
  let window: RawValue | undefined = layerTrees[template];
  for (const segment of windowPath) {
    if (!isDictionary(window)) return undefined;
    window = window[segment];
  }
  return window;
}

/** The dictionary members of a window that land qualified. */
function windowMembers(window: RawTree): string[] {
  return Object.keys(window).filter(
    (memberKey) =>
      !(SPECIAL_KEYS as readonly string[]).includes(memberKey) &&
      !memberKey.startsWith(NOTE_KEY_PREFIX) &&
      !memberKey.startsWith(GUARD_KEY_PREFIX) &&
      isDictionary(window[memberKey]),
  );
}

/** Build the generated member for a cited window member, plus the
 * field declarations of its re-anchored references. */
function buildGeneratedMember({
  layerName,
  entry,
  citationKey,
  template,
  cut,
  windowPath,
  memberKey,
  member,
  path,
}: {
  layerName: LayerName;
  entry: PathReference;
  citationKey: string;
  template: LayerName;
  cut: number;
  windowPath: readonly string[];
  memberKey: string;
  member: RawValue;
  path: string[];
}): { generated: RawTree; fieldDeclarations: Declaration[] } {
  const generatedKey = citationKey + "." + memberKey;
  const generated: RawTree = {
    refines: [
      new PathReference({
        anchor: entry.anchor,
        path: asLayerPath([
          ...entry.path.slice(0, cut + 1),
          ...windowPath,
          asPathSegment(memberKey),
        ]),
      }),
    ],
  };
  const fieldDeclarations: Declaration[] = [];
  if (isDictionary(member)) {
    for (const memberField of Object.keys(member)) {
      if (memberField === "refines") continue;
      const value = member[memberField];
      if (value instanceof PathReference && value.anchor === template && value.path.length > 0) {
        generated[memberField] = new PathReference({
          anchor: layerName,
          path: asLayerPath([
            ...value.path.slice(0, -1),
            asPathSegment(citationKey + "." + (value.path[value.path.length - 1] ?? "")),
          ]),
        });
        fieldDeclarations.push({
          layer: layerName,
          path: asLayerPath([...path, generatedKey]),
          key: memberField,
          mode: "override",
        });
      }
    }
  }
  return { generated, fieldDeclarations };
}

/** The mutable state of one expansion walk: the generated-node marks
 * and the declaration table. */
interface WalkContext {
  layerName: LayerName;
  layerTrees: Record<string, RawTree>;
  declarations: Declaration[];
}

/** Expand the refines equation of one node when it crosses a citation.
 * Returns true when the pass generated at least one member. */
function expandNodeRefines({ node, path, context }: { node: RawTree; path: string[]; context: WalkContext }): boolean {
  // The cast is sound: the mark is only ever set by this module, on generated nodes.
  if ((node as MarkedRawTree)[GENERATED_NODE_MARK] === true) return false;
  if (!Array.isArray(node.refines)) return false;
  let changed = false;
  const kept: RawValue[] = [];
  for (const entry of node.refines) {
    const outcome = expandRefinesEntry({ entry, node, path, context });
    if (!outcome.consumed) kept.push(entry);
    changed = changed || outcome.generated;
  }
  node.refines = kept;
  return changed;
}

/** Expand one refines entry against a crossing citation. Returns whether
 * the entry was consumed by the expansion and whether it generated at
 * least one member. */
function expandRefinesEntry({ entry, node, path, context }: { entry: RawValue; node: RawTree; path: string[]; context: WalkContext }): { consumed: boolean; generated: boolean } {
  const { layerName, layerTrees, declarations } = context;
  if (!(entry instanceof PathReference) || entry.path.length === 0) return { consumed: false, generated: false };
  const crossing = findCitationCrossing({ entry, layerTrees });
  if (crossing === null) return { consumed: false, generated: false };
  const windowPath = entry.path.slice(crossing.cut + 1);
  const window = resolveWindow({ layerTrees, template: crossing.template, windowPath });
  if (!isDictionary(window)) return { consumed: false, generated: false };
  const members = windowMembers(window);
  if (members.length === 0) return { consumed: false, generated: false };
  let generatedAny = false;
  for (const memberKey of members) {
    const generatedKey = crossing.citationKey + "." + memberKey;
    if (generatedKey in node) continue;
    const { generated, fieldDeclarations } = buildGeneratedMember({
      layerName, entry, citationKey: crossing.citationKey, template: crossing.template,
      cut: crossing.cut, windowPath, memberKey, member: window[memberKey] as RawValue /* windowMembers filtered to dictionaries */, path,
    });
    Object.defineProperty(generated, GENERATED_NODE_MARK, { value: true, enumerable: false });
    node[generatedKey] = generated;
    declarations.push({ layer: layerName, path: asLayerPath(path), key: generatedKey, mode: "new" });
    declarations.push(...fieldDeclarations);
    generatedAny = true;
  }
  return { consumed: true, generated: generatedAny };
}

/** Walk one node: expand its equation, then descend into the member
 * dictionaries (never into the internal note and guard keys). */
function walkNode({ node, path, context }: { node: RawTree; path: string[]; context: WalkContext }): boolean {
  const changedHere = expandNodeRefines({ node, path, context });
  let changedBelow = false;
  for (const key of Object.keys(node)) {
    if (key === "refines" || key.startsWith(NOTE_KEY_PREFIX) || key.startsWith(GUARD_KEY_PREFIX)) continue;
    if (isDictionary(node[key])) {
      changedBelow = walkNode({ node: node[key], path: [...path, key], context }) || changedBelow;
    }
  }
  return changedHere || changedBelow;
}

/** Expand the citations of the compiled layer trees. The trees are
 * rewritten in place (the mechanism IS a rewrite); the generated
 * declarations fall into the same table as the acts of the writing. */
export function expandCitations({
  layerTrees,
  declarations,
}: {
  layerTrees: Record<string, RawTree>;
  declarations: Declaration[];
}): Record<string, RawTree> {
  // The generated members are finite: they carry the persistent
  // generated-node mark, so the expansion never replays on them -
  // within one call and across calls alike.
  let changed = true;
  let pass = 0;
  while (changed && pass++ < EXPANSION_PASS_LIMIT) {
    changed = false;
    for (const layerName of Object.keys(layerTrees)) {
      const context: WalkContext = { layerName: asLayerName(layerName), layerTrees, declarations };
      changed = walkNode({ node: layerTrees[layerName] ?? {}, path: [], context }) || changed;
    }
  }
  return layerTrees;
}
