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
// The verdict KINDS are data (the panels display them); the
// statistics count the judged units, not the verdicts. The
// declaration and shadow passes belong to the assembly strates of
// the other items; this module never judges them. Everything here
// is pure: the space and the layer list arrive as parameters.

import {
  AddressView,
  LayerReference,
  PathReference,
  type Address,
  type RawValue,
  isDictionary,
} from "./addresses.ts";
import {
  type LayerName,
  type LayerPath,
  asLayerPath,
  flatAddressKey,
  encodeKeySegment,
} from "./identifiers.ts";
import { Space } from "./space.ts";
import {
  type CheckContract,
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

// ---- the named constants of the validation --------------------------

/** The separator inside a confrontation key, between the couple
 * name and the two poses - a control character that never occurs
 * in a rendered pose or an encoded key segment. */
const IDENTITY_SEPARATOR = "\u0001";

/** The reserved prefix of a note entry inside a data dictionary - a
 * note is never a check definition, a test, or a binding. */
const NOTE_PREFIX = "__note:";

/** The special key under which a layer's root carries the couples
 * of the declarative strate. */
const CHECK_DEFINITIONS_KEY = "check-definitions";

/** The special key under which a layer's root carries its embedded
 * test contract. */
const TESTS_KEY = "tests";

/** The special key under which a layer's root carries its slot
 * bindings. */
const BINDINGS_KEY = "bindings";

/** The root reading level of a check contract. */
const LEVEL_ROOT = "root";

/** The instance reading level of a check contract. */
const LEVEL_INSTANCE = "instance";

/** The closed set of the verdict kinds - data, displayed by the
 * panels. */
export type VerdictKind =
  | "unknown-label"
  | "check-vacant"
  | "dead-binding"
  | "expectation-violated"
  | "redefined-check"
  | "unsupported-level"
  | "missing-condition"
  | "unreadable-formula"
  | "template-out-of-scope";

/** One verdict: a kind (data, displayed by the panels) and the fact
 * that narrates it. */
export interface Verdict {
  kind: VerdictKind;
  fact: MessageFact;
}

/** The measured counts of a validation: the units each pass judged. */
export type ValidationStatistics = {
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
  statistics: ValidationStatistics;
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
  const tests = layerNode[TESTS_KEY];
  if (!isDictionary(tests)) return [];
  const expectations: ExpectedRead[] = [];
  for (const [address, expectation] of Object.entries(tests)) {
    if (address.startsWith(NOTE_PREFIX)) continue;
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
export function readMatchesExpectation({
  read,
  expectation,
}: {
  read: unknown;
  expectation: RawValue;
}): boolean {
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
      expectation.every((item, index) => readMatchesExpectation({ read: read[index], expectation: item }))
    );
  }
  return read === expectation;
}

/** The rendering of an address view inside a verdict: the address
 * tuple form `@layer/path`. */
function addressViewRenderingOf(value: AddressView): string {
  return "@" + value.layer + (value.path.length ? "/" + value.path.join("/") : "");
}

/** The rendering of a path reference inside a verdict: the anchored
 * address form `@anchor/path`. */
function pathReferenceRenderingOf(value: PathReference): string {
  return "@" + value.anchor + (value.path.length ? "/" + value.path.join("/") : "");
}

/** The rendering of the special scalar and reference expectations -
 * null, undefined, the references, quoted strings, plain numbers
 * and booleans; null when the value is none of those. */
function specialExpectationOf(value: unknown): string | null {
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  if (value instanceof AddressView) return addressViewRenderingOf(value);
  if (value instanceof LayerReference) return "@" + value.layer;
  if (value instanceof PathReference) return pathReferenceRenderingOf(value);
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return null;
}

/** The rendering of a dictionary read: its keyed entries, the
 * bracketed list's mirror - never the Object default
 * stringification, which says nothing. */
function dictionaryRenderingOf(value: Record<string, RawValue>): string {
  return "{" + Object.keys(value).map((key) => key + ": " + formatExpectation(value[key])).join(", ") + "}";
}

/** The rendering of an expectation or a read inside a verdict: the
 * address tuple form, quoted strings, bracketed lists. */
export function formatExpectation(value: unknown): string {
  const special = specialExpectationOf(value);
  if (special !== null) return special;
  if (Array.isArray(value)) return "[" + value.map(formatExpectation).join(", ") + "]";
  if (isDictionary(value)) return dictionaryRenderingOf(value);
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
    if (isDictionary(node) && isDictionary(node[CHECK_DEFINITIONS_KEY]) && tag in node[CHECK_DEFINITIONS_KEY]) {
      return true;
    }
  }
  return false;
}

/** The shared observation of the validation: the labels each layer
 * carries, the ancestry map (who descends from whom), and the
 * flattened walks - one per layer - shared by the vacancy and
 * couple passes. */
interface ValidationObservation {
  contracts: Record<string, CheckContract>;
  slotContracts: Record<string, Record<string, "root" | "instance">>;
  labelsOf: Map<LayerName, Set<string>>;
  ancestorsOf: Map<LayerName, Set<LayerName>>;
  walkedOf: Map<LayerName, Address[]>;
}

function observationOf({ space, layerNames }: ValidationInput): ValidationObservation {
  const contracts = registryContractsOf({ space });
  const slotContracts: Record<string, Record<string, "root" | "instance">> = {};
  for (const [tag, contract] of Object.entries(contracts)) {
    slotContracts[tag] = slotReadingLevelsOf(contract);
  }
  const labelsOf = new Map<LayerName, Set<string>>();
  const ancestorsOf = new Map<LayerName, Set<LayerName>>();
  const walkedOf = new Map<LayerName, Address[]>();
  for (const layer of layerNames) {
    labelsOf.set(layer, carriedLabelsOf({ space, layer }));
    const ancestors = new Set<LayerName>();
    for (const [sourceLayer, sourcePath] of space.closure({ layer, path: [] })) {
      if (sourcePath.length === 0) ancestors.add(sourceLayer);
    }
    ancestorsOf.set(layer, ancestors);
    walkedOf.set(layer, walkFlattened({ space, layer }));
  }
  return { contracts, slotContracts, labelsOf, ancestorsOf, walkedOf };
}

/** (b) the carried labels against the registry: a label is known
 * through a contract or a readable couple, never through an
 * execution. */
function labelPass({
  space,
  layerNames,
  observation,
  verdicts,
  statistics,
}: {
  space: Space;
  layerNames: readonly LayerName[];
  observation: ValidationObservation;
  verdicts: Verdict[];
  statistics: ValidationStatistics;
}): void {
  for (const layer of layerNames) {
    for (const tag of observation.labelsOf.get(layer) ?? []) {
      if (observation.contracts[tag] === undefined && !layerHasCoupleDefinition({ space, layer, tag })) {
        verdicts.push({ kind: "unknown-label", fact: fact({ code: "unknown-label", parameters: { layer, tag } }) });
      } else {
        statistics.labels++;
      }
    }
  }
}

/** (b2) the vacancies: a check carried but unable to judge. The
 * verdict answers for the acts that can answer - a local pose, and
 * the root-level slots of a layer's own check; the inherited
 * instance slots are the inventory's business, the type binds
 * them, the root never sees them. */
function vacancyPass({
  space,
  layerNames,
  observation,
  verdicts,
  statistics,
}: {
  space: Space;
  layerNames: readonly LayerName[];
  observation: ValidationObservation;
  verdicts: Verdict[];
  statistics: ValidationStatistics;
}): void {
  const vacancies = vacantChecksOf({
    space,
    layerNames,
    contracts: observation.contracts,
    walkedOf: (layer) => observation.walkedOf.get(layer) ?? [],
  });
  for (const vacancy of vacancies) {
    if (vacancy.posed || (vacancy.level === LEVEL_ROOT && vacancy.address[1].length === 0)) {
      statistics.vacant++;
      verdicts.push({
        kind: "check-vacant",
        fact: fact({
          code: "vacant-check",
          parameters: {
            where: whereOf(vacancy.address),
            tag: vacancy.tag,
            slot: vacancy.slot,
          },
        }),
      });
    }
  }
}

/** The dead bindings of ONE slot bound at a layer's root: every
 * check of a descending layer that reads the slot at the instance
 * level. */
function deadBindingsOfSlot({
  layer,
  slot,
  layerNames,
  observation,
  verdicts,
  statistics,
}: {
  layer: LayerName;
  slot: string;
  layerNames: readonly LayerName[];
  observation: ValidationObservation;
  verdicts: Verdict[];
  statistics: ValidationStatistics;
}): void {
  for (const readingLayer of layerNames) {
    if (readingLayer === layer) continue;
    if (!observation.ancestorsOf.get(readingLayer)?.has(layer)) continue;
    for (const tag of observation.labelsOf.get(readingLayer) ?? []) {
      if (observation.slotContracts[tag]?.[slot] === LEVEL_INSTANCE) {
        statistics.deadBindings++;
        verdicts.push({
          kind: "dead-binding",
          fact: fact({ code: "dead-binding", parameters: { layer, slot, tag, readingLayer } }),
        });
      }
    }
  }
}

/** (c) the dead bindings: a slot bound at a layer's root, read at
 * the instance level by a check of a descending layer - the
 * binding is dead for that check, whatever the scene. */
function deadBindingPass({
  space,
  layerNames,
  observation,
  verdicts,
  statistics,
}: {
  space: Space;
  layerNames: readonly LayerName[];
  observation: ValidationObservation;
  verdicts: Verdict[];
  statistics: ValidationStatistics;
}): void {
  for (const layer of layerNames) {
    const root = space.raw({ layer, path: [] });
    if (!isDictionary(root) || !isDictionary(root[BINDINGS_KEY])) continue;
    for (const slot of Object.keys(root[BINDINGS_KEY])) {
      deadBindingsOfSlot({ layer, slot, layerNames, observation, verdicts, statistics });
    }
  }
}

/** The read one expectation replays, with the failure cause
 * preserved when the read throws - never swallowed. */
function readOfExpectation({
  space,
  layer,
  expectation,
}: {
  space: Space;
  layer: LayerName;
  expectation: ExpectedRead;
}): { read: unknown; failure: string | null } {
  try {
    return {
      read: space.read({ layer, path: asLayerPath(expectation.path), key: expectation.key }),
      failure: null,
    };
  } catch (error) {
    return { read: undefined, failure: error instanceof Error ? error.message : String(error) };
  }
}

/** (e) the embedded test contract replays: each layer's own tests,
 * read against the assembly as it stands. */
function testPass({
  space,
  layerNames,
  verdicts,
  statistics,
}: {
  space: Space;
  layerNames: readonly LayerName[];
  verdicts: Verdict[];
  statistics: ValidationStatistics;
}): void {
  for (const layer of layerNames) {
    for (const expectation of expectationsOf(space.raw({ layer, path: [] }))) {
      statistics.tests++;
      const { read, failure } = readOfExpectation({ space, layer, expectation });
      if (!readMatchesExpectation({ read, expectation: expectation.expectation })) {
        statistics.betrayed++;
        verdicts.push({
          kind: "expectation-violated",
          fact: fact({
            code: "expectation-violated",
            parameters: {
              layer,
              address: expectation.address,
              expected: formatExpectation(expectation.expectation),
              read: formatExpectation(read),
              ...(failure === null ? {} : { cause: failure }),
            },
          }),
        });
      }
    }
  }
}

/** One couple pose met at an address: the source that carries it,
 * the couple's name, and the raw record. */
interface CouplePose {
  sourceLayer: LayerName;
  sourcePath: LayerPath;
  name: string;
  rawCouple: RawValue;
}

/** The couple poses an address's closure carries - the notes are
 * not poses. */
function posesAtAddressOf({ space, address }: { space: Space; address: Address }): CouplePose[] {
  const poses: CouplePose[] = [];
  for (const [sourceLayer, sourcePath] of space.closure({ layer: address[0], path: address[1] })) {
    const node = space.raw({ layer: sourceLayer, path: sourcePath });
    if (!isDictionary(node) || !isDictionary(node[CHECK_DEFINITIONS_KEY])) continue;
    for (const [name, rawCouple] of Object.entries(node[CHECK_DEFINITIONS_KEY])) {
      if (name.startsWith(NOTE_PREFIX)) continue;
      poses.push({ sourceLayer, sourcePath, name, rawCouple });
    }
  }
  return poses;
}

/** The layer::path rendering of a pose. */
function poseOf(pose: CouplePose): string {
  return pose.sourceLayer + "::" + (pose.sourcePath.join("/") || ".");
}

/** (f) the couples confront, per co-visible address: only the poses
 * the same closure reads meet each other - two sibling branches
 * never confront. A re-pose is tolerated up to the canonical
 * identity - the renaming of the quantified variables aside, the
 * ENTIRE couple: level, condition, judgments. The closure reads
 * specific-first: the pose met first is the descendant, the
 * re-poser; the pose read now is its ancestor, the definer. One
 * verdict per confrontation, the definer narrated first. */
function coupleConfrontationPass({
  space,
  layerNames,
  observation,
  verdicts,
  statistics,
}: {
  space: Space;
  layerNames: readonly LayerName[];
  observation: ValidationObservation;
  verdicts: Verdict[];
  statistics: ValidationStatistics;
}): void {
  const redefinitions = new Set<string>();
  for (const layer of layerNames) {
    for (const address of observation.walkedOf.get(layer) ?? []) {
      const firstPoseOf = new Map<string, { pose: string; canonical: string }>();
      for (const couplePose of posesAtAddressOf({ space, address })) {
        const pose = poseOf(couplePose);
        const read = checkCoupleOfRecord(couplePose.rawCouple);
        if (read === null) continue;
        const canonical = canonicalCoupleOf({
          level: read.level === LEVEL_ROOT || read.level === LEVEL_INSTANCE ? read.level : LEVEL_ROOT,
          condition: read.condition,
          judgments: read.judgments,
        });
        const first = firstPoseOf.get(couplePose.name);
        if (first === undefined) {
          firstPoseOf.set(couplePose.name, { pose, canonical });
          continue;
        }
        if (first.pose === pose || first.canonical === canonical) continue; // idempotence: the identical re-pose is tolerated
        const confrontation = [couplePose.name, pose, first.pose].map(encodeKeySegment).join(IDENTITY_SEPARATOR);
        if (redefinitions.has(confrontation)) continue;
        redefinitions.add(confrontation);
        statistics.redefined++;
        verdicts.push({
          kind: "redefined-check",
          fact: fact({
            code: "redefined-check",
            parameters: { name: couplePose.name, definer: pose, reposer: first.pose },
          }),
        });
      }
    }
  }
}

/** The readability verdicts of ONE judgment: the `when` against the
 * couple's condition, the formula's parse, the message templates
 * inside the judgment's quantified scope. */
function judgmentVerdictsOf({
  where,
  name,
  judgment,
  condition,
}: {
  where: string;
  name: string;
  judgment: { when: string | null; formula: string; message: string };
  condition: string | null;
}): Verdict[] {
  const verdicts: Verdict[] = [];
  if (judgment.when !== null && condition === null) {
    verdicts.push({
      kind: "missing-condition",
      fact: fact({ code: "missing-condition", parameters: { where, name } }),
    });
  }
  const parsed = tryParseFormula(judgment.formula);
  if (!("formula" in parsed)) {
    verdicts.push({
      kind: "unreadable-formula",
      fact: fact({ code: "unreadable-formula", parameters: { tag: name, detail: parsed.error } }),
    });
    return verdicts;
  }
  const scope = quantifiedVariablesOf({ formula: parsed.formula });
  const templates = templateTermsOf(judgment.message);
  if (templates === null) {
    verdicts.push({
      kind: "unreadable-formula",
      fact: fact({
        code: "unreadable-formula",
        parameters: { tag: name, detail: "template: '" + judgment.message + "'" },
      }),
    });
    return verdicts;
  }
  for (const template of templates) {
    if (!scope.includes(template.term.variable)) {
      verdicts.push({
        kind: "template-out-of-scope",
        fact: fact({
          code: "template-out-of-scope",
          parameters: {
            name,
            term:
              template.term.variable +
              (template.term.segments.length ? "/" + template.term.segments.join("/") : ""),
          },
        }),
      });
    }
  }
  return verdicts;
}

/** The readability verdicts of ONE pose: the level the reading
 * judges at, then every judgment's formulas and message templates. */
function coupleVerdictsOf({ pose }: { pose: CouplePose }): Verdict[] {
  const read = checkCoupleOfRecord(pose.rawCouple);
  if (read === null) return [];
  const where = poseOf(pose);
  const verdicts: Verdict[] = [];
  if (read.level !== LEVEL_ROOT) {
    verdicts.push({
      kind: "unsupported-level",
      fact: fact({ code: "unsupported-level", parameters: { where, name: pose.name, level: read.level } }),
    });
  }
  for (const judgment of read.judgments) {
    verdicts.push(...judgmentVerdictsOf({ where, name: pose.name, judgment, condition: read.condition }));
  }
  return verdicts;
}

/** (f2) the readability of each pose, deduplicated by (source,
 * path, name): a couple the reading cannot read is refused HERE -
 * the execution never meets it. */
function coupleReadabilityPass({
  space,
  layerNames,
  observation,
  verdicts,
  statistics,
}: {
  space: Space;
  layerNames: readonly LayerName[];
  observation: ValidationObservation;
  verdicts: Verdict[];
  statistics: ValidationStatistics;
}): void {
  const judgedPoses = new Set<string>();
  for (const layer of layerNames) {
    for (const address of observation.walkedOf.get(layer) ?? []) {
      for (const couplePose of posesAtAddressOf({ space, address })) {
        const poseKey =
          flatAddressKey({ layer: couplePose.sourceLayer, path: couplePose.sourcePath }) +
          IDENTITY_SEPARATOR +
          encodeKeySegment(couplePose.name);
        if (judgedPoses.has(poseKey)) continue;
        judgedPoses.add(poseKey);
        statistics.couples++;
        verdicts.push(...coupleVerdictsOf({ pose: couplePose }));
      }
    }
  }
}

/** The synchronous, pure validation of an assembly. The passes judge
 * in a fixed order - labels, vacancies, dead bindings, tests,
 * couples - and the verdicts of one pass never depend on another's
 * output: each reads the space and the contracts alone. */
export function validateSpace({ space, layerNames }: ValidationInput): ValidationOutcome {
  const verdicts: Verdict[] = [];
  const statistics: ValidationStatistics = {
    layers: layerNames.length,
    labels: 0,
    vacant: 0,
    deadBindings: 0,
    tests: 0,
    betrayed: 0,
    couples: 0,
    redefined: 0,
  };
  const observation = observationOf({ space, layerNames });
  labelPass({ space, layerNames, observation, verdicts, statistics });
  vacancyPass({ space, layerNames, observation, verdicts, statistics });
  deadBindingPass({ space, layerNames, observation, verdicts, statistics });
  testPass({ space, layerNames, verdicts, statistics });
  coupleConfrontationPass({ space, layerNames, observation, verdicts, statistics });
  coupleReadabilityPass({ space, layerNames, observation, verdicts, statistics });
  return { verdicts, statistics };
}
