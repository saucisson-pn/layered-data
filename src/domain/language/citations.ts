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
  // The generated members are finite: their refines cross a citation
  // without being equations - the expansion never replays on them.
  const generatedNodes = new Set<string>();
  let changed = true;
  let pass = 0;
  while (changed && pass++ < EXPANSION_PASS_LIMIT) {
    changed = false;
    for (const layerName of Object.keys(layerTrees)) {
      const walk = (node: RawTree, path: string[]): void => {
        if (Array.isArray(node.refines) && !generatedNodes.has(layerName + "::" + path.join("/"))) {
          const kept: RawValue[] = [];
          for (const entry of node.refines) {
            if (!(entry instanceof PathReference) || entry.path.length === 0) {
              kept.push(entry);
              continue;
            }
            // ---- does the path cross a citation? The window lives in
            // the template, never in the citation.
            let citationKey = "";
            let template: string | null = null;
            let cut = -1;
            let current: RawValue | undefined = layerTrees[entry.anchor];
            for (const [index, segment] of entry.path.entries()) {
              if (!isDictionary(current)) {
                break;
              }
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
            if (template === null || cut < 0) {
              kept.push(entry);
              continue;
            }
            const windowPath = entry.path.slice(cut + 1);
            let window: RawValue | undefined = layerTrees[template];
            for (const segment of windowPath) {
              if (!isDictionary(window)) {
                window = undefined;
                break;
              }
              window = window[segment];
            }
            // Window not found: the reference stays as written - the
            // closure will tell its silence, the expansion never lies.
            if (!isDictionary(window)) {
              kept.push(entry);
              continue;
            }
            // An equation UNIONIZES MEMBERS: only the dictionary keys
            // of the window land qualified; a window of scalar data is
            // not a union, the reference travels whole and the closure
            // will read it late, through the citation.
            const members = Object.keys(window).filter(
              (memberKey) =>
                !(SPECIAL_KEYS as readonly string[]).includes(memberKey) &&
                !memberKey.startsWith(NOTE_KEY_PREFIX) &&
                !memberKey.startsWith(GUARD_KEY_PREFIX) &&
                isDictionary(window[memberKey]),
            );
            if (members.length === 0) {
              kept.push(entry);
              continue;
            }
            for (const memberKey of members) {
              const generatedKey = citationKey + "." + memberKey;
              // Already set by hand: the writing wins.
              if (generatedKey in node) continue;
              const member = window[memberKey];
              // The generated member refines the cited member BY ITS
              // PATH: the anchor is the citing layer, the path CROSSES
              // the citation - the closure of the citation link
              // contains the template, the read finds the window
              // there; the data stays in the template.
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
              // The declarations of the re-anchored fields wait: a
              // field is declared only after its own member, and at
              // the address where it lands - inside the generated
              // member, not beside it.
              const fieldDeclarations: Declaration[] = [];
              if (isDictionary(member)) {
                for (const memberField of Object.keys(member)) {
                  if (memberField === "refines") continue;
                  const value = member[memberField];
                  // The internal references of the cited member are
                  // re-anchored on the citing layer, designated key
                  // qualified: the generated arc points into the
                  // citing layer, never into the template.
                  if (value instanceof PathReference && value.anchor === template && value.path.length > 0) {
                    generated[memberField] = new PathReference({
                      anchor: asLayerName(layerName),
                      path: asLayerPath([
                        ...value.path.slice(0, -1),
                        asPathSegment(citationKey + "." + (value.path[value.path.length - 1] ?? "")),
                      ]),
                    });
                    fieldDeclarations.push({
                      layer: asLayerName(layerName),
                      path: asLayerPath([...path, generatedKey]),
                      key: memberField,
                      mode: "override",
                    });
                  }
                }
              }
              node[generatedKey] = generated;
              generatedNodes.add(layerName + "::" + [...path, generatedKey].join("/"));
              declarations.push({
                layer: asLayerName(layerName),
                path: asLayerPath(path),
                key: generatedKey,
                mode: "new",
              });
              declarations.push(...fieldDeclarations);
              changed = true;
            }
          }
          node.refines = kept;
        }
        for (const key of Object.keys(node)) {
          if (key === "refines" || key.startsWith(NOTE_KEY_PREFIX) || key.startsWith(GUARD_KEY_PREFIX)) continue;
          if (isDictionary(node[key])) walk(node[key], [...path, key]);
        }
      };
      walk(layerTrees[layerName] ?? {}, []);
    }
  }
  return layerTrees;
}
