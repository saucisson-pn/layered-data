// Assembly validation: the verdict pass that answers for the check
// strates and the embedded test contract before any execution.
//
// (b) every carried check label must be KNOWN - a contract of the
// registry layer, or a readable couple of the closure;
// (b2) the vacancies - a check carried but unable to judge, its
// required slot unbound where its contract makes it judge;
// (c) the dead bindings - an instance-level slot bound at a layer's
// root is unreadable for every check of a layer that descends from
// it (the type lives in the arc's closure, the root never sees it);
// (e) the embedded test contract replays - a betrayed expected read
// is a verdict wherever it lives;
// (f) the couples confront per co-visible address - a re-pose is
// tolerated up to the canonical identity, a divergent one is a
// verdict naming the genealogy - then each pose is judged for
// readability: the level, the condition, the formulas, and the
// message templates inside their judgment's quantified scope.
//
// The verdict KINDS are data (the panels display them); the stats
// count the judged units, not the verdicts. The declaration and
// shadow passes belong to the assembly strates of the other items;
// this module never judges them. Everything here is pure: the space
// and the layer list arrive as parameters.

import {
  AddressView,
  LayerReference,
  PathReference,
  type Address,
  type RawValue,
  isDictionary,
} from "./addresses.ts";
import { type LayerName, type LayerPath, flatAddressKey, encodeKeySegment } from "./identifiers.ts";
import { Space } from "./space.ts";
import {
  canonicalCoupleOf,
  carriedLabelsOf,
  checkCoupleOfRecord,
  registryContractsOf,
  slotReadingLevelsOf,
  vacantChecksOf,
  walkFlattened,
} from "./checks.ts";
import { quantifiedVariablesOf, templateTermsOf, tryParseFormula } from "./formulas.ts";
import { fact, type MessageFact } from "./messages.ts";

/** One verdict: a kind (data, displayed by the panels) and the fact
 * that narrates it. */
export interface Verdict {
  kind: string;
  fact: MessageFact;
}

/** The measured counts of a validation: the units each pass judged. */
export type ValidationStats = {
  layers: number;
  labels: number;
  vacant: number;
  deadBindings: number;
  tests: number;
  betrayed: number;
  couples: number;
  redefined: number;
};

export interface ValidationOutcome {
  verdicts: Verdict[];
  stats: ValidationStats;
}

// ---- the embedded test contract -------------------------------------

/** One expected read: the address of a `tests` entry, split into
 * (path, key), and the expectation it compares against. */
export interface ExpectedRead {
  address: string;
  path: string[];
  key: string;
  expectation: RawValue;
}

/** The expected reads a layer's own root carries under the special
 * key `tests` - `{path/key: expectation}`. The contract never
 * sediments: each layer replays its own, the inherited `tests` of a
 * refinement stay out. */
export function expectationsOf(layerNode: unknown): ExpectedRead[] {
  if (!isDictionary(layerNode)) return [];
  const tests = layerNode["tests"];
  if (!isDictionary(tests)) return [];
  const expectations: ExpectedRead[] = [];
  for (const [address, expectation] of Object.entries(tests)) {
    if (address.startsWith("__note:")) continue;
    const segments = address.split("/");
    expectations.push({
      address,
      path: segments.slice(0, -1),
      key: segments[segments.length - 1] ?? "",
      expectation,
    });
  }
  return expectations;
}

/** Whether a read answers its expectation: `absent` (null) wants
 * null, a layer reference wants the exact layer, a path reference
 * the exact resolved address, a list compares term by term,
 * everything else compares by identity. */
export function readMatchesExpectation(read: unknown, expectation: RawValue): boolean {
  if (expectation === null) return read === null;
  if (expectation instanceof LayerReference) {
    return read instanceof AddressView && read.layer === expectation.layer;
  }
  if (expectation instanceof PathReference) {
    return (
      read instanceof AddressView &&
      read.layer === expectation.anchor &&
      read.path.length === expectation.path.length &&
      expectation.path.every((segment, index) => segment === read.path[index])
    );
  }
  if (Array.isArray(expectation)) {
    return (
      Array.isArray(read) &&
      read.length === expectation.length &&
      expectation.every((item, index) => readMatchesExpectation(read[index], item))
    );
  }
  return read === expectation;
}

/** The rendering of an expectation or a read inside a verdict: the
 * address tuple form, quoted strings, bracketed lists. */
export function formatExpectation(value: unknown): string {
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  if (value instanceof AddressView) {
    return "@" + value.layer + (value.path.length ? "/" + value.path.join("/") : "");
  }
  if (value instanceof LayerReference) return "@" + value.layer;
  if (value instanceof PathReference) {
    return "@" + value.anchor + (value.path.length ? "/" + value.path.join("/") : "");
  }
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(formatExpectation).join(", ") + "]";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  // A dictionary read: its keyed entries, the bracketed list's mirror -
  // never the Object default stringification, which says nothing.
  if (isDictionary(value)) {
    return "{" + Object.keys(value).map((key) => key + ": " + formatExpectation(value[key])).join(", ") + "}";
  }
  // Whatever the reader never produces (a bigint, a symbol): JSON's
  // rendering, not the default one.
  return JSON.stringify(value) ?? "unreadable";
}

// ---- the validation -------------------------------------------------

export interface ValidationInput {
  space: Space;
  layerNames: readonly LayerName[];
}

/** The layer::path rendering of an address - the form every verdict
 * narrates in. */
function whereOf(address: Address): string {
  return address[0] + "::" + (address[1].join("/") || ".");
}

/** Whether the closure of a layer's root carries a readable couple
 * for a tag - the tag known through its formula, not through the
 * registry's contracts. */
function layerHasCoupleDefinition({ space, layer, tag }: { space: Space; layer: LayerName; tag: string }): boolean {
  for (const [sourceLayer, sourcePath] of space.closure({ layer, path: [] })) {
    const node = space.raw({ layer: sourceLayer, path: sourcePath });
    if (isDictionary(node) && isDictionary(node["check-definitions"]) && tag in node["check-definitions"]) {
      return true;
    }
  }
  return false;
}

/** The synchronous, pure validation of an assembly. The passes judge
 * in a fixed order - labels, vacancies, dead bindings, tests,
 * couples - and the verdicts of one pass never depend on another's
 * output: each reads the space and the contracts alone. */
export function validateSpace({ space, layerNames }: ValidationInput): ValidationOutcome {
  const verdicts: Verdict[] = [];
  const stats: ValidationStats = {
    layers: layerNames.length,
    labels: 0,
    vacant: 0,
    deadBindings: 0,
    tests: 0,
    betrayed: 0,
    couples: 0,
    redefined: 0,
  };

  // ---- the shared observation: the labels each layer carries and
  // the ancestry map - who descends from whom - both read from the
  // root closures, and the flattened walks, one per layer, shared
  // by the vacancy and couple passes.
  const contracts = registryContractsOf({ space });
  const slotContracts: Record<string, Record<string, "root" | "instance">> = {};
  for (const [tag, contract] of Object.entries(contracts)) {
    slotContracts[tag] = slotReadingLevelsOf(contract);
  }
  const labelsOf = new Map<LayerName, Set<string>>();
  const ancestorsOf = new Map<LayerName, Set<LayerName>>();
  const walkedOf = new Map<LayerName, Address[]>();
  for (const layer of layerNames) {
    const labels = carriedLabelsOf({ space, layer });
    labelsOf.set(layer, labels);
    const ancestors = new Set<LayerName>();
    for (const [sourceLayer, sourcePath] of space.closure({ layer, path: [] })) {
      if (sourcePath.length === 0) ancestors.add(sourceLayer);
    }
    ancestorsOf.set(layer, ancestors);
    walkedOf.set(layer, walkFlattened({ space, layer }));
  }

  // ---- (b) the carried labels against the registry: a label is
  // known through a contract or a readable couple, never through
  // an execution.
  for (const layer of layerNames) {
    for (const tag of labelsOf.get(layer) ?? []) {
      if (contracts[tag] === undefined && !layerHasCoupleDefinition({ space, layer, tag })) {
        verdicts.push({ kind: "unknown-label", fact: fact({ code: "unknown-label", params: { layer, tag } }) });
      } else {
        stats.labels++;
      }
    }
  }

  // ---- (b2) the vacancies: a check carried but unable to judge.
  // The verdict answers for the acts that can answer - a local
  // pose, and the root-level slots of a layer's own check; the
  // inherited instance slots are the inventory's business, the
  // type binds them, the root never sees them.
  const vacancies = vacantChecksOf({ space, layerNames, contracts, walkedOf: (layer) => walkedOf.get(layer) ?? [] });
  for (const vacancy of vacancies) {
    if (vacancy.posed || (vacancy.level === "root" && vacancy.address[1].length === 0)) {
      stats.vacant++;
      verdicts.push({
        kind: "check-vacant",
        fact: fact({ code: "vacant-check", params: {
          where: whereOf(vacancy.address),
          tag: vacancy.tag,
          slot: vacancy.slot,
        } }),
      });
    }
  }

  // ---- (c) the dead bindings: a slot bound at a layer's root,
  // read at the instance level by a check of a descending layer -
  // the binding is dead for that check, whatever the scene.
  for (const layer of layerNames) {
    const root = space.raw({ layer, path: [] });
    if (!isDictionary(root) || !isDictionary(root["bindings"])) continue;
    for (const slot of Object.keys(root["bindings"])) {
      for (const readingLayer of layerNames) {
        if (readingLayer === layer) continue;
        if (!ancestorsOf.get(readingLayer)?.has(layer)) continue;
        for (const tag of labelsOf.get(readingLayer) ?? []) {
          if (slotContracts[tag]?.[slot] === "instance") {
            stats.deadBindings++;
            verdicts.push({
              kind: "dead-binding",
              fact: fact({ code: "dead-binding", params: { layer, slot, tag, readingLayer } }),
            });
          }
        }
      }
    }
  }

  // ---- (e) the embedded test contract replays: each layer's own
  // tests, read against the assembly as it stands.
  for (const layer of layerNames) {
    for (const expectation of expectationsOf(space.raw({ layer, path: [] }))) {
      stats.tests++;
      let read: unknown;
      try {
        read = space.read({
          layer,
          path: expectation.path as LayerPath,
          key: expectation.key,
        });
      } catch {
        read = undefined;
      }
      if (!readMatchesExpectation(read, expectation.expectation)) {
        stats.betrayed++;
        verdicts.push({
          kind: "expectation-violated",
          fact: fact({ code: "expectation-violated", params: {
            layer,
            address: expectation.address,
            expected: formatExpectation(expectation.expectation),
            read: formatExpectation(read),
          } }),
        });
      }
    }
  }

  // ---- (f) the couples confront, per co-visible address: only
  // the poses the same closure reads meet each other - two sibling
  // branches never confront. A re-pose is tolerated up to the
  // canonical identity - the renaming of the quantified variables
  // aside, the ENTIRE couple: level, condition, judgments. The
  // closure reads specific-first: the pose met first is the
  // descendant, the re-poser; the pose read now is its ancestor,
  // the definer. One verdict per confrontation, the definer
  // narrated first.
  const redefinitions = new Set<string>();
  for (const layer of layerNames) {
    for (const address of walkedOf.get(layer) ?? []) {
      const firstPoseOf = new Map<string, { pose: string; canonical: string }>();
      for (const [sourceLayer, sourcePath] of space.closure({ layer: address[0], path: address[1] })) {
        const node = space.raw({ layer: sourceLayer, path: sourcePath });
        if (!isDictionary(node) || !isDictionary(node["check-definitions"])) continue;
        for (const [name, rawCouple] of Object.entries(node["check-definitions"])) {
          if (name.startsWith("__note:")) continue;
          const pose = sourceLayer + "::" + (sourcePath.join("/") || ".");
          const read = checkCoupleOfRecord(rawCouple);
          if (read === null) continue;
          const canonical = canonicalCoupleOf({
            level: read.level === "root" || read.level === "instance" ? read.level : "root",
            condition: read.condition,
            judgments: read.judgments,
          });
          const first = firstPoseOf.get(name);
          if (first === undefined) {
            firstPoseOf.set(name, { pose, canonical });
            continue;
          }
          if (first.pose === pose || first.canonical === canonical) continue; // idempotence: the identical re-pose is tolerated
          const confrontation = [name, pose, first.pose].map(encodeKeySegment).join("\u0001");
          if (redefinitions.has(confrontation)) continue;
          redefinitions.add(confrontation);
          stats.redefined++;
          verdicts.push({
            kind: "redefined-check",
            fact: fact({ code: "redefined-check", params: { name, definer: pose, reposer: first.pose } }),
          });
        }
      }
    }
  }

  // ---- (f2) the readability of each pose, deduplicated by
  // (source, path, name): the level the reading judges at, the
  // condition a judgment's `when` names, the formulas the
  // interpreter parses, and the message templates inside their
  // judgment's quantified scope. A couple the reading cannot read
  // is refused HERE - the execution never meets it.
  const judgedPoses = new Set<string>();
  for (const layer of layerNames) {
    for (const address of walkedOf.get(layer) ?? []) {
      for (const [sourceLayer, sourcePath] of space.closure({ layer: address[0], path: address[1] })) {
        const node = space.raw({ layer: sourceLayer, path: sourcePath });
        if (!isDictionary(node) || !isDictionary(node["check-definitions"])) continue;
        for (const [name, rawCouple] of Object.entries(node["check-definitions"])) {
          if (name.startsWith("__note:")) continue;
          const poseKey = flatAddressKey({ layer: sourceLayer, path: sourcePath }) + "\u0001" + encodeKeySegment(name);
          if (judgedPoses.has(poseKey)) continue;
          const read = checkCoupleOfRecord(rawCouple);
          if (read === null) continue;
          judgedPoses.add(poseKey);
          stats.couples++;
          const where = sourceLayer + "::" + (sourcePath.join("/") || ".");
          if (read.level !== "root") {
            verdicts.push({
              kind: "unsupported-level",
              fact: fact({ code: "unsupported-level", params: { where, name, level: read.level } }),
            });
          }
          for (const judgment of read.judgments) {
            if (judgment.when !== null && read.condition === null) {
              verdicts.push({
                kind: "missing-condition",
                fact: fact({ code: "missing-condition", params: { where, name } }),
              });
            }
            const parsed = tryParseFormula(judgment.formula);
            if (!("formula" in parsed)) {
              verdicts.push({
                kind: "unreadable-formula",
                fact: fact({ code: "unreadable-formula", params: { tag: name, detail: parsed.error } }),
              });
              continue;
            }
            const scope = quantifiedVariablesOf(parsed.formula);
            const templates = templateTermsOf(judgment.message);
            if (templates === null) {
              verdicts.push({
                kind: "unreadable-formula",
                fact: fact({ code: "unreadable-formula", params: {
                  tag: name,
                  detail: "template: '" + judgment.message + "'",
                } }),
              });
              continue;
            }
            for (const template of templates) {
              if (!scope.includes(template.term.variable)) {
                verdicts.push({
                  kind: "template-out-of-scope",
                  fact: fact({ code: "template-out-of-scope", params: {
                    name,
                    term:
                      template.term.variable +
                      (template.term.segments.length ? "/" + template.term.segments.join("/") : ""),
                  } }),
                });
              }
            }
          }
        }
      }
    }
  }

  return { verdicts, stats };
}