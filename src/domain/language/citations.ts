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

import { asLayerName, asLayerPath, asPathSegment } from "../identifiers.ts";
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

/** A citation: a dictionary whose refines is a single layer reference,
 * with the identifier posed - the cited piece is the window designated
 * by the path that follows. Returns the template layer name, or null
 * when the node is not a citation. */
const citationTemplateOf = (node: unknown): string | null => {
  if (!isDictionary(node) || !Array.isArray(node.refines)) return null;
  const refinements = node.refines;
  if (refinements.length !== 1 || !(refinements[0] instanceof LayerReference)) return null;
  return node.identifier !== null && node.identifier !== undefined
    ? refinements[0].layer
    : null;
};

/** The mutable state of one expansion run: the generated members are
 * finite - their refines cross a citation without being equations,
 * the expansion never replays on them. */
interface ExpansionContext {
  layerTrees: Record<string, RawTree>;
  generatedNodes: Set<string>;
  declarations: Declaration[];
  state: { changed: boolean };
}

/** Where does the path of a reference cross a citation? The window
 * lives in the template, never in the citation. */
const citationCrossingOf = ({
  entry,
  layerTrees,
}: {
  entry: PathReference;
  layerTrees: Record<string, RawTree>;
}): { citationKey: string; template: string; cut: number } | null => {
  let current: RawValue | undefined = layerTrees[entry.anchor];
  for (const [index, segment] of entry.path.entries()) {
    if (!isDictionary(current)) break;
    current = current[segment];
    if (current === undefined) break;
    if (index + 1 < entry.path.length) {
      const template = citationTemplateOf(current);
      if (template !== null) return { citationKey: segment, template, cut: index };
    }
  }
  return null;
};

/** Resolve the cited window in the template: the path after the
 * citation, read segment by segment. A window that does not resolve
 * is undefined - the reference then travels as written. */
const windowOf = ({
  layerTrees,
  template,
  windowPath,
}: {
  layerTrees: Record<string, RawTree>;
  template: string;
  windowPath: readonly string[];
}): RawTree | undefined => {
  let window: RawValue | undefined = layerTrees[template];
  for (const segment of windowPath) {
    if (!isDictionary(window)) return undefined;
    window = window[segment];
  }
  return isDictionary(window) ? window : undefined;
};

/** The members of a window an equation unionizes: the designed
 * dictionary members only - special keys and the internal note/guard
 * keys never surface. A window of scalar data is not a union. */
const unionizedMembersOf = ({ window }: { window: RawTree }): string[] =>
  Object.keys(window).filter(
    (memberKey) =>
      !(SPECIAL_KEYS as readonly string[]).includes(memberKey) &&
      !memberKey.startsWith(NOTE_KEY_PREFIX) &&
      !memberKey.startsWith(GUARD_KEY_PREFIX) &&
      isDictionary(window[memberKey]),
  );

/** Build the generated member for one unionized member of the window:
 * it refines the cited member BY ITS PATH - the anchor is the citing
 * layer, the path CROSSES the citation, the closure of the citation
 * link contains the template, the read finds the window there, the
 * data stays in the template - and its internal template references
 * land re-anchored on the citing layer, designated key qualified. */
const generatedMemberOf = ({
  entry,
  crossing,
  windowPath,
  memberKey,
  member,
  layerName,
  path,
}: {
  entry: PathReference;
  crossing: { citationKey: string; template: string; cut: number };
  windowPath: readonly string[];
  memberKey: string;
  member: RawTree;
  layerName: string;
  path: string[];
}): { generated: RawTree; fieldDeclarations: Declaration[] } => {
  const generated: RawTree = {
    refines: [
      new PathReference({
        anchor: entry.anchor,
        path: asLayerPath([...entry.path.slice(0, crossing.cut + 1), ...windowPath, asPathSegment(memberKey)]),
      }),
    ],
  };
  // The declarations of the re-anchored fields wait: a field is
  // declared only after its own member, and at the address where it
  // lands - inside the generated member, not beside it.
  const fieldDeclarations: Declaration[] = [];
  for (const memberField of Object.keys(member)) {
    if (memberField === "refines") continue;
    const value = member[memberField];
    if (value instanceof PathReference && value.anchor === crossing.template && value.path.length > 0) {
      generated[memberField] = new PathReference({
        anchor: asLayerName(layerName),
        path: asLayerPath([
          ...value.path.slice(0, -1),
          asPathSegment(crossing.citationKey + "." + (value.path[value.path.length - 1] ?? "")),
        ]),
      });
      fieldDeclarations.push({
        layer: asLayerName(layerName),
        path: asLayerPath([...path, crossing.citationKey + "." + memberKey]),
        key: memberField,
        mode: "override",
      });
    }
  }
  return { generated, fieldDeclarations };
};

/** Expand one refines entry of a node. When its path crosses a
 * citation, the unionized members of the window land qualified and
 * the equation is consumed; otherwise the entry travels as written.
 * Returns the entries to keep and whether anything was generated. */
const expandEntry = ({
  entry,
  node,
  path,
  layerName,
  context,
}: {
  entry: RawValue;
  node: RawTree;
  path: string[];
  layerName: string;
  context: ExpansionContext;
}): { kept: RawValue[]; changed: boolean } => {
  if (!(entry instanceof PathReference) || entry.path.length === 0) return { kept: [entry], changed: false };
  const crossing = citationCrossingOf({ entry, layerTrees: context.layerTrees });
  if (crossing === null) return { kept: [entry], changed: false };
  const windowPath = entry.path.slice(crossing.cut + 1);
  // Window not found: the reference stays as written - the closure
  // will tell its silence, the expansion never lies.
  const window = windowOf({ layerTrees: context.layerTrees, template: crossing.template, windowPath });
  if (window === undefined) return { kept: [entry], changed: false };
  const members = unionizedMembersOf({ window });
  if (members.length === 0) return { kept: [entry], changed: false };
  const kept: RawValue[] = [];
  let changed = false;
  for (const memberKey of members) {
    const generatedKey = crossing.citationKey + "." + memberKey;
    // Already set by hand: the writing wins.
    if (generatedKey in node) continue;
    const member = window[memberKey];
    if (!isDictionary(member)) continue;
    const built = generatedMemberOf({
      entry,
      crossing,
      windowPath,
      memberKey,
      member,
      layerName,
      path,
    });
    node[generatedKey] = built.generated;
    context.generatedNodes.add(layerName + "::" + [...path, generatedKey].join("/"));
    context.declarations.push({
      layer: asLayerName(layerName),
      path: asLayerPath(path),
      key: generatedKey,
      mode: "new",
    });
    context.declarations.push(...built.fieldDeclarations);
    changed = true;
  }
  return { kept, changed };
};

/** Walk one node of a layer tree: expand its equations, then descend
 * into the designed members - the internal note/guard keys are data
 * of the compilation, never walked. */
const walkNode = ({
  node,
  path,
  layerName,
  context,
}: {
  node: RawTree;
  path: string[];
  layerName: string;
  context: ExpansionContext;
}): void => {
  if (Array.isArray(node.refines) && !context.generatedNodes.has(layerName + "::" + path.join("/"))) {
    const kept: RawValue[] = [];
    for (const entry of node.refines) {
      const result = expandEntry({ entry, node, path, layerName, context });
      kept.push(...result.kept);
      context.state.changed = context.state.changed || result.changed;
    }
    node.refines = kept;
  }
  for (const key of Object.keys(node)) {
    if (key === "refines" || key.startsWith(NOTE_KEY_PREFIX) || key.startsWith(GUARD_KEY_PREFIX)) continue;
    const child = node[key];
    if (isDictionary(child)) walkNode({ node: child, path: [...path, key], layerName, context });
  }
};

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
  const context: ExpansionContext = {
    layerTrees,
    generatedNodes: new Set<string>(),
    declarations,
    state: { changed: true },
  };
  let pass = 0;
  while (context.state.changed && pass++ < EXPANSION_PASS_LIMIT) {
    context.state.changed = false;
    for (const layerName of Object.keys(layerTrees)) {
      walkNode({ node: layerTrees[layerName] ?? {}, path: [], layerName, context });
    }
  }
  return layerTrees;
}
