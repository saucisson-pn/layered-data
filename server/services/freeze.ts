import { parseLanguage } from "../../src/domain/language/parser.ts";
import { compileLanguage } from "../../src/domain/language/compiler.ts";
import { makeSpace } from "../../src/domain/space.ts";
import type { Space } from "../../src/domain/space.ts";
import type { RawTree } from "../../src/domain/addresses.ts";
import { classifyVersionDiff } from "../../src/domain/versionClassifier.ts";
import type { VersionLevel } from "../../src/domain/versionClassifier.ts";
import { layerClosurePaths, measuredFingerprintsOf } from "../../src/domain/versioning.ts";
import type { FormalismName } from "../../src/domain/formalismNames.ts";
import type { LayerName } from "../../src/domain/identifiers.ts";
import type { StateStore } from "./ports.ts";
import { policeAssembly } from "./staging.ts";
import type { StagingLogger, StagingVerdict } from "./staging.ts";
import { certifiedFingerprintsOf, resolveBareName } from "./versioning.ts";
import {
  SHARED_LAYERS_NAMESPACE,
  SHARED_LAYER_SCHEMA_VERSION,
  parseSharedLayerRecord,
  sharedLayerStoreKey,
  sharedLayerToJson,
} from "../models/sharedLayers.ts";
import type { SharedLayerRecord } from "../models/sharedLayers.ts";
import {
  buildFormalismVersionRecord,
  formalismVersionStoreKey,
  formalismVersionToJson,
  nextSemVer,
} from "../models/formalismVersions.ts";
import type { FormalismVersionRecord } from "../models/formalismVersions.ts";
import { layerOwnershipStoreKey, parseLayerOwnershipRecord } from "../models/users.ts";

// The freeze service (issue 36, ADR-0108 draft rule 1, original #155
// to #157): the freeze is the only writer of the formalism-version
// records, exactly like the original's freeze verb. The act snapshots
// the owned formalism's draft source, assembles it with the built-in
// corpus it refines, polices the assembly through the protocol's own
// verdicts (policeAssembly, issue 34 - a diamond, a major cycle or a
// drift is refused, never stamped), classifies the diff against the
// previous frozen version through the workshop's classifier (issue
// 33 - the level is computed, never declared), stamps the next
// semver (1.0.0 for a first freeze, the draft replaces semver's 0.x.y
// zone), measures the certified dump's fingerprint over the assembled
// tree and writes the immutable version record. The formalism's live
// record moves to the frozen status: read-only from then on (original
// #155), and the staging protocol's frozen signature refuses any
// later claim on its name with the formalism-frozen verdict (original
// #156). The way out is the fork (original #157): the owner reopens
// the frozen record as the draft of its next version - the source is
// carried forward, nothing is rewritten - and the next freeze
// classifies against the last frozen version and stamps the superior
// semver. The frozen version stays readable and refinable forever:
// the version records are append-only, no act edits or deletes one.
// The gesture and publish acts carry the frozen signature themselves
// (frozenFormalismNamesOf below), the same defense in depth as the
// built-in signature (original ADR-0103 decision 4).

/** One built-in layer the assembly inlines: its name and the source text that writes it. */
export interface BuiltinLayerSource {
  readonly name: string;
  readonly source: string;
}

/**
 * Every formalism whose live record the freeze made read-only: the
 * staging protocol's frozen signature (issue 36, original #156). The
 * read walks the shared-layers namespace and keeps the frozen
 * records' names - a corrupt record is rejected loudly by the
 * contract parser, never skipped silently.
 */
export async function frozenFormalismNamesOf(options: { readonly store: StateStore }): Promise<readonly FormalismName[]> {
  const keys = await options.store.keys(SHARED_LAYERS_NAMESPACE);
  const names: FormalismName[] = [];
  for (const key of keys) {
    const raw = await options.store.get(key);
    if (raw === undefined) {
      // Unreachable in practice: keys() just listed this key; a
      // vanished record between the listing and the read is a loud
      // failure, never a silent skip.
      throw new Error(`shared layer record vanished mid-read: ${key}`);
    }
    const record = parseSharedLayerRecord(raw);
    if (record.status === "frozen") {
      names.push(record.name);
    }
  }
  return names;
}

/** Fields of assembleFormalismSpace. */
export interface AssembleFormalismSpaceOptions {
  /** The draft source block: the formalism's own layer definitions. */
  readonly source: string;
  /** The built-in layers the assembly inlines (the corpus the door serves). */
  readonly builtinLayerSources: readonly BuiltinLayerSource[];
}

/**
 * Assembles the space a freeze polices: the draft's compiled trees
 * over the built-in corpus's compiled trees, one space, the kernel's
 * own makeSpace branding the names. The corpus is read-only, the
 * draft's claims win on their own names (a draft never claims a
 * built-in name - the staging refused it at publication), and the
 * assembly order follows the catalog's sorted listing.
 */
export function assembleFormalismSpace(options: AssembleFormalismSpaceOptions): Space {
  const trees: Record<string, RawTree> = {};
  for (const builtin of options.builtinLayerSources) {
    const parsed = parseLanguage({ source: builtin.source });
    if (parsed.diagnostics.length > 0) {
      // Unreachable in practice: the catalog refused a corpus with
      // diagnostics at boot; a diagnostic here is a loud failure,
      // never a thinner assembly.
      throw new Error(`built-in layer source does not parse: ${builtin.name}`);
    }
    const compiled = compileLanguage({ layers: parsed.layers });
    for (const [name, tree] of Object.entries(compiled.layers)) {
      trees[name] = tree;
    }
  }
  const parsed = parseLanguage({ source: options.source });
  if (parsed.diagnostics.length > 0) {
    // The caller judges the draft's diagnostics through its own
    // verdicts before assembling; a diagnostic reaching the assembly
    // is a loud failure, never a silently partial space.
    throw new Error(`draft source does not parse: ${parsed.diagnostics[0]?.code}`);
  }
  const compiled = compileLanguage({ layers: parsed.layers });
  for (const [name, tree] of Object.entries(compiled.layers)) {
    trees[name] = tree;
  }
  return makeSpace(trees);
}

/** The outcome of one freeze act. */
export type FreezeOutcome =
  | { readonly outcome: "frozen"; readonly version: FormalismVersionRecord; readonly level: VersionLevel | null; readonly record: SharedLayerRecord }
  | { readonly outcome: "unclaimed" }
  | { readonly outcome: "owned-by-another"; readonly ownerSubject: string }
  | { readonly outcome: "refused"; readonly verdicts: readonly StagingVerdict[] };

/** Fields of freezeFormalism. */
export interface FreezeFormalismOptions {
  readonly store: StateStore;
  /** The formalism being frozen (@owner/name); the door already judged its grammar and namespace. */
  readonly name: FormalismName;
  /** The authenticated account asking; the act derives ownership from the stored claim, never from the caller. */
  readonly ownerSubject: string;
  /** The instant of the freeze as an ISO 8601 UTC timestamp. */
  readonly now: string;
  /** The built-in signature the act itself refuses to touch. */
  readonly readonlyLayerNames: readonly LayerName[];
  /** The built-in corpus the assembly inlines. */
  readonly builtinLayerSources: readonly BuiltinLayerSource[];
  /** The section narration sink, injected by the caller. */
  readonly logger: StagingLogger;
}

/**
 * Freezes one owned formalism (issue 36, original #155): the draft's
 * source is snapshotted into an immutable version record stamped with
 * the classifier's level and the next semver, the certified dump's
 * fingerprint is measured over the assembled tree, the assembly is
 * policed first (a diamond, a cycle or a drift is a refusal carrying
 * the protocol's verdicts, never a stamped record), and the live
 * record moves to the frozen status - read-only from then on, the
 * fork the only way back to a draft. The act itself refuses the
 * built-in signature (defense in depth), refuses an unowned or
 * foreign name, and refuses a formalism already frozen with the
 * protocol's own formalism-frozen verdict.
 */
export async function freezeFormalism(options: FreezeFormalismOptions): Promise<FreezeOutcome> {
  const { store, name, ownerSubject, now, readonlyLayerNames, builtinLayerSources, logger } = options;
  logger("DEBUG", "freeze.enter", { name });
  // Justification: the parser brands every declared name as a LayerName, so a FormalismName compares against the signature as one; a built-in name is bare by definition.
  if (readonlyLayerNames.some((builtin) => builtin === (name as string))) {
    return { outcome: "unclaimed" };
  }
  const ownershipRaw = await store.get(layerOwnershipStoreKey(name));
  if (ownershipRaw === undefined) {
    return { outcome: "unclaimed" };
  }
  const ownership = parseLayerOwnershipRecord(ownershipRaw);
  if (ownership.ownerSubject !== ownerSubject) {
    return { outcome: "owned-by-another", ownerSubject: ownership.ownerSubject };
  }
  const recordRaw = await store.get(sharedLayerStoreKey(name));
  if (recordRaw === undefined) {
    // Unreachable in practice: the ownership claim exists and points
    // at this owner, so a vanished layer record is a loud failure,
    // never a silently frozen name.
    throw new Error(`shared layer record vanished mid-freeze: ${name}`);
  }
  const record = parseSharedLayerRecord(recordRaw);
  if (record.status === "frozen") {
    // The freeze never rewrites a frozen formalism (original #157):
    // the refusal is the protocol's own verdict, pointing at the
    // fork - the superior version whose level the classifier
    // computes.
    return { outcome: "refused", verdicts: [{ code: "formalism-frozen", layer: name as unknown as LayerName }] };
  }
  const parsed = parseLanguage({ source: record.source });
  const verdicts: StagingVerdict[] = [];
  for (const diagnostic of parsed.diagnostics) {
    verdicts.push({ code: "source-diagnostic", diagnostic });
  }
  if (verdicts.length > 0) {
    return { outcome: "refused", verdicts };
  }
  logger("DEBUG", "freeze.assembly", { name, builtinCount: builtinLayerSources.length });
  const space = assembleFormalismSpace({ source: record.source, builtinLayerSources });
  if (space.layers[name] === undefined) {
    // Unreachable in practice: the publish door enforced that the
    // source writes exactly the named formalism; a record whose
    // source writes another name is a loud failure, never a frozen
    // forgery.
    throw new Error(`the record's source does not write the formalism ${name}`);
  }
  // The certified fingerprints the drift verdicts compare against
  // (ADR-0108 draft rule 4): each closure dependency's latest frozen
  // version record carries one, measured at its own certification -
  // a dependency without a frozen version (a built-in, another
  // account's draft) certifies nothing yet, and absence is never a
  // guess.
  const dependencyNames = [
    ...new Set(layerClosurePaths({ space, layer: name as unknown as LayerName }).map((entry) => entry.name).filter((dependency) => dependency !== name)),
  ];
  const certifiedFingerprints = await certifiedFingerprintsOf({ store, names: dependencyNames });
  for (const verdict of policeAssembly({ space, hostLayer: name as unknown as LayerName, certifiedFingerprints, logger })) {
    verdicts.push(verdict);
  }
  if (verdicts.length > 0) {
    return { outcome: "refused", verdicts };
  }
  const previous = await resolveBareName({ store, name });
  const previousTree: RawTree | null =
    previous === null
      ? null
      : compileLanguage({ layers: parseLanguage({ source: previous.source }).layers }).layers[name] ?? null;
  const draftTree = compileLanguage({ layers: parsed.layers }).layers[name];
  if (draftTree === undefined) {
    // Unreachable in practice: the assembly above holds the formalism's tree.
    throw new Error(`the draft's compiled tree vanished: ${name}`);
  }
  const level: VersionLevel | null = previousTree === null ? null : classifyVersionDiff({ previous: previousTree, next: draftTree });
  const semver = nextSemVer({ previous: previous?.semver ?? null, level: level ?? "PATCH" });
  const fingerprint = measuredFingerprintsOf({ space, layers: [name] })[name];
  if (fingerprint === undefined) {
    // Unreachable in practice: the assembly holds the formalism's tree, so the measurement answers.
    throw new Error(`the assembled dump was not measured: ${name}`);
  }
  const version = buildFormalismVersionRecord({ name, semver, source: record.source, frozenAt: now, dumpFingerprint: fingerprint });
  await store.set({ key: formalismVersionStoreKey({ name, semver: version.semver }), value: formalismVersionToJson(version) });
  const frozen = parseSharedLayerRecord({
    schema_version: SHARED_LAYER_SCHEMA_VERSION,
    name: record.name,
    owner_subject: record.ownerSubject,
    status: "frozen",
    visibility: record.visibility,
    source: record.source,
    updated_at: now,
  });
  await store.set({ key: sharedLayerStoreKey(name), value: sharedLayerToJson(frozen) });
  logger("DEBUG", "freeze.stamped", { name, semver: version.semver, level: level ?? "first", fingerprint });
  return { outcome: "frozen", version, level, record: frozen };
}

/** The outcome of one fork act. */
export type ForkOutcome =
  | { readonly outcome: "forked"; readonly record: SharedLayerRecord }
  | { readonly outcome: "unclaimed" }
  | { readonly outcome: "owned-by-another"; readonly ownerSubject: string }
  | { readonly outcome: "not-frozen" };

/** Fields of forkFormalism. */
export interface ForkFormalismOptions {
  readonly store: StateStore;
  /** The frozen formalism being forked (@owner/name); the door already judged its grammar and namespace. */
  readonly name: FormalismName;
  /** The authenticated account asking; the act derives ownership from the stored claim, never from the caller. */
  readonly ownerSubject: string;
  /** The instant of the fork as an ISO 8601 UTC timestamp. */
  readonly now: string;
  /** The built-in signature the act itself refuses to touch. */
  readonly readonlyLayerNames: readonly LayerName[];
  /** The section narration sink, injected by the caller. */
  readonly logger: StagingLogger;
}

/**
 * Reopens one owned frozen formalism as the draft of its next
 * version (issue 36, original #157): the source is carried forward
 * unchanged - the fork is the way out of the formalism-frozen
 * refusal, never a rewrite - the status moves back to draft, and
 * the next freeze classifies the edited draft against the last
 * frozen version and stamps the superior semver. The frozen version
 * itself stays immutable and refinable forever. A fork aimed at a
 * draft is refused: a draft is already the working copy, nothing to
 * fork.
 */
export async function forkFormalism(options: ForkFormalismOptions): Promise<ForkOutcome> {
  const { store, name, ownerSubject, now, readonlyLayerNames, logger } = options;
  logger("DEBUG", "fork.enter", { name });
  // Justification: the parser brands every declared name as a LayerName, so a FormalismName compares against the signature as one; a built-in name is bare by definition.
  if (readonlyLayerNames.some((builtin) => builtin === (name as string))) {
    return { outcome: "unclaimed" };
  }
  const ownershipRaw = await store.get(layerOwnershipStoreKey(name));
  if (ownershipRaw === undefined) {
    return { outcome: "unclaimed" };
  }
  const ownership = parseLayerOwnershipRecord(ownershipRaw);
  if (ownership.ownerSubject !== ownerSubject) {
    return { outcome: "owned-by-another", ownerSubject: ownership.ownerSubject };
  }
  const recordRaw = await store.get(sharedLayerStoreKey(name));
  if (recordRaw === undefined) {
    // Unreachable in practice: the ownership claim exists and points
    // at this owner, so a vanished layer record is a loud failure,
    // never a silently forked name.
    throw new Error(`shared layer record vanished mid-fork: ${name}`);
  }
  const record = parseSharedLayerRecord(recordRaw);
  if (record.status !== "frozen") {
    return { outcome: "not-frozen" };
  }
  const forked = parseSharedLayerRecord({
    schema_version: SHARED_LAYER_SCHEMA_VERSION,
    name: record.name,
    owner_subject: record.ownerSubject,
    status: "draft",
    visibility: record.visibility,
    source: record.source,
    updated_at: now,
  });
  await store.set({ key: sharedLayerStoreKey(name), value: sharedLayerToJson(forked) });
  logger("DEBUG", "fork.reopened", { name });
  return { outcome: "forked", record: forked };
}
