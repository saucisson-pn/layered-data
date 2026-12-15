import { parseLanguage } from "../../src/domain/language/parser.ts";
import { compileLanguage } from "../../src/domain/language/compiler.ts";
import { makeSpace } from "../../src/domain/space.ts";
import type { Space } from "../../src/domain/space.ts";
import type { RawTree } from "../../src/domain/addresses.ts";
import { classifyVersionDiff } from "../../src/domain/versionClassifier.ts";
import type { VersionLevel } from "../../src/domain/versionClassifier.ts";
import { layerClosurePaths, measuredFingerprintsOf } from "../../src/domain/versioning.ts";
import type { FormalismName } from "../../src/domain/formalismNames.ts";
import { asLayerName } from "../../src/domain/identifiers.ts";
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
import type { FormalismVersionRecord, VersionedFormalismName } from "../models/formalismVersions.ts";
import { asFormalismName } from "../../src/domain/formalismNames.ts";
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
//
// The kernel is a set of built-in frozen formalisms (issue 37,
// original #158, #159): one freeze mechanism for the trunk and the
// user layers. stampBuiltinCorpus is the boot-time face of the same
// stamping core - it assembles the corpus the catalog serves, polices
// it through the same verdicts, classifies each built-in against its
// last stamped version and stamps the superior semver, so a built-in
// carries a version record and a certified fingerprint exactly like a
// user formalism: one concept, one verdict family, one resolution.
// The stamp is idempotent - an unchanged corpus writes nothing, a
// changed one stamps the classifier's level - and the version numbers
// only grow (append-only history, ADR-0108 draft rule 1). The
// publication flow (original #159) is the same either way: a draft is
// born private, the first freeze stamps 1.0.0 - the publication - and
// the visibility rules alone decide who reads the frozen record.

/** One built-in layer the assembly inlines: its name and the source text that writes it. */
export interface BuiltinLayerSource {
  readonly name: LayerName;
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

/** Fields of compileBuiltinTrees. */
interface CompileBuiltinTreesOptions {
  readonly builtinLayerSources: readonly BuiltinLayerSource[];
}

/**
 * The built-in corpus's compiled trees, the shared loop of every
 * assembly: a corpus source that does not parse is a loud failure,
 * never a thinner assembly (the catalog refused diagnostics at boot).
 */
function compileBuiltinTrees(options: CompileBuiltinTreesOptions): Record<string, RawTree> {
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
  return trees;
}

/** Fields of assembleBuiltinSpace. */
export interface AssembleBuiltinSpaceOptions {
  /** The built-in layers the assembly inlines (the corpus the catalog serves). */
  readonly builtinLayerSources: readonly BuiltinLayerSource[];
}

/**
 * Assembles the built-in corpus alone, the space the boot stamping
 * polices and measures (issue 37): one space, the kernel's own
 * makeSpace branding the names, the catalog's order preserved.
 */
export function assembleBuiltinSpace(options: AssembleBuiltinSpaceOptions): Space {
  return makeSpace({ trees: compileBuiltinTrees({ builtinLayerSources: options.builtinLayerSources }) });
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
  const trees = compileBuiltinTrees({ builtinLayerSources: options.builtinLayerSources });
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
  return makeSpace({ trees: trees });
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

/** Fields of stampFormalismVersion. */
interface StampFormalismVersionOptions {
  readonly store: StateStore;
  /** The formalism being stamped: a user formalism's @owner/name or a built-in's bare name (issue 37). */
  readonly name: VersionedFormalismName;
  /** The source snapshot the record carries. */
  readonly source: string;
  /** The compiled tree the classifier compares. */
  readonly hostTree: RawTree;
  /** The measured fingerprint of the certified dump. */
  readonly fingerprint: string;
  /** The instant of the stamp as an ISO 8601 UTC timestamp. */
  readonly now: string;
}

/**
 * The one stamping core (issue 37, original #158): resolves the last
 * frozen version, classifies the tree against its compiled snapshot
 * through the workshop classifier (the level is computed, never
 * declared; null on a first freeze), stamps the next semver (1.0.0
 * for a first publication) and writes the immutable version record.
 * The user freeze and the boot stamping share it - one mechanism for
 * the trunk and the user layers.
 */
async function stampFormalismVersion(options: StampFormalismVersionOptions): Promise<{ readonly version: FormalismVersionRecord; readonly level: VersionLevel | null }> {
  const { store, name, source, hostTree, fingerprint, now } = options;
  const previous = await resolveBareName({ store, name });
  const previousTree: RawTree | null =
    previous === null
      ? null
      : compileLanguage({ layers: parseLanguage({ source: previous.source }).layers }).layers[name] ?? null;
  const level: VersionLevel | null = previousTree === null ? null : classifyVersionDiff({ previous: previousTree, next: hostTree });
  const semver = nextSemVer({ previous: previous?.semver ?? null, level: level ?? "PATCH" });
  const version = buildFormalismVersionRecord({ name, semver, source, frozenAt: now, dumpFingerprint: fingerprint });
  await store.set({ key: formalismVersionStoreKey({ name, semver: version.semver }), value: formalismVersionToJson(version) });
  return { version, level };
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
/** Fields of gateOnClaim. */
interface GateOnClaimOptions {
  readonly store: StateStore;
  readonly name: FormalismName;
  readonly ownerSubject: string;
  readonly readonlyLayerNames: readonly LayerName[];
}

/** The gate of the claim: either the shared-layer record the freeze may proceed on, or the early outcome that stops it. */
type FreezeGate =
  | { readonly gate: "proceed"; readonly record: SharedLayerRecord }
  | { readonly gate: "stop"; readonly outcome: FreezeOutcome };

/** The ownership and frozen-status checks that open the freeze act. */
async function gateOnClaim(options: GateOnClaimOptions): Promise<FreezeGate> {
  const { store, name, ownerSubject, readonlyLayerNames } = options;
  // Justification: the parser brands every declared name as a LayerName, so a FormalismName compares against the signature as one; a built-in name is bare by definition.
  if (readonlyLayerNames.some((builtin) => builtin === (name as string))) {
    return { gate: "stop", outcome: { outcome: "unclaimed" } };
  }
  const ownershipRaw = await store.get(layerOwnershipStoreKey(name));
  if (ownershipRaw === undefined) {
    return { gate: "stop", outcome: { outcome: "unclaimed" } };
  }
  const ownership = parseLayerOwnershipRecord(ownershipRaw);
  if (ownership.ownerSubject !== ownerSubject) {
    return { gate: "stop", outcome: { outcome: "owned-by-another", ownerSubject: ownership.ownerSubject } };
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
    return { gate: "stop", outcome: { outcome: "refused", verdicts: [{ code: "formalism-frozen", layer: asLayerName(name) }] } };
  }
  return { gate: "proceed", record };
}

/** Fields of policedAssemblyVerdicts. */
interface PolicedAssemblyVerdictsOptions {
  readonly store: StateStore;
  readonly record: SharedLayerRecord;
  readonly builtinLayerSources: readonly BuiltinLayerSource[];
  readonly name: FormalismName;
  readonly logger: StagingLogger;
}

/** The source diagnostics and the assembly-policing verdicts of the draft, plus the assembled space when the draft is clean. */
async function policedAssemblyVerdicts(options: PolicedAssemblyVerdictsOptions): Promise<{ readonly verdicts: StagingVerdict[]; readonly space: Space | null }> {
  const { store, record, builtinLayerSources, name, logger } = options;
  const parsed = parseLanguage({ source: record.source });
  const verdicts: StagingVerdict[] = [];
  for (const diagnostic of parsed.diagnostics) {
    verdicts.push({ code: "source-diagnostic", diagnostic });
  }
  if (verdicts.length > 0) {
    return { verdicts, space: null };
  }
  logger("DEBUG", "freeze.assembly", { name, builtinCount: builtinLayerSources.length });
  const space = assembleFormalismSpace({ source: record.source, builtinLayerSources });
  const layer = asLayerName(name);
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
    ...new Set(layerClosurePaths({ space, layer }).map((entry) => asFormalismName(entry.name)).filter((dependency) => dependency !== asFormalismName(layer))),
  ];
  const certifiedFingerprints = await certifiedFingerprintsOf({ store, names: dependencyNames });
  for (const verdict of policeAssembly({ space, hostLayer: layer, certifiedFingerprints, logger })) {
    verdicts.push(verdict);
  }
  return { verdicts, space };
}

/** The measured fingerprint of the assembled dump of one layer, a loud failure when the assembly does not hold it. */
function fingerprintOf(options: { readonly space: Space; readonly layer: LayerName; readonly name: FormalismName }): string {
  const fingerprint = measuredFingerprintsOf({ space: options.space, layers: [options.layer] })[options.layer];
  if (fingerprint === undefined) {
    // Unreachable in practice: the assembly holds the formalism's tree, so the measurement answers.
    throw new Error(`the assembled dump was not measured: ${options.name}`);
  }
  return fingerprint;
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
  const gate = await gateOnClaim({ store, name, ownerSubject, readonlyLayerNames });
  if (gate.gate === "stop") {
    return gate.outcome;
  }
  const record = gate.record;
  const policed = await policedAssemblyVerdicts({ store, record, builtinLayerSources, name, logger });
  if (policed.verdicts.length > 0 || policed.space === null) {
    return { outcome: "refused", verdicts: policed.verdicts };
  }
  const space = policed.space;
  const layer = asLayerName(name);
  const draftTree = compileLanguage({ layers: parseLanguage({ source: record.source }).layers }).layers[name];
  if (draftTree === undefined) {
    // Unreachable in practice: the assembly above holds the formalism's tree.
    throw new Error(`the draft's compiled tree vanished: ${name}`);
  }
  const fingerprint = fingerprintOf({ space, layer, name });
  const { version, level } = await stampFormalismVersion({ store, name, source: record.source, hostTree: draftTree, fingerprint, now });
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

/** Fields of stampBuiltinCorpus. */
export interface StampBuiltinCorpusOptions {
  readonly store: StateStore;
  /** The built-in corpus the catalog serves: the kernel, stamped as frozen formalisms (issue 37). */
  readonly builtinLayerSources: readonly BuiltinLayerSource[];
  /** The instant of the stamp as an ISO 8601 UTC timestamp. */
  readonly now: string;
  /** The section narration sink, injected by the caller. */
  readonly logger: StagingLogger;
}

/**
 * Stamps the built-in corpus as frozen formalisms at boot (issue 37,
 * original #158): one freeze mechanism for the trunk and the user
 * layers. The corpus is assembled once, policed through the same
 * verdicts as a user freeze (a diamond or a major cycle inside the
 * corpus is a loud boot failure, never a stamped kernel) and each
 * built-in is stamped through the same core as the user freeze: the
 * classifier judges the diff against the last stamped version (the
 * level is computed, never declared), the next semver is stamped
 * (1.0.0 for a built-in the store has never seen) and the certified
 * dump's fingerprint is measured over the assembled corpus. The
 * stamp is idempotent: a built-in whose measured fingerprint equals
 * its latest stamped fingerprint is unchanged and writes nothing, so
 * an unchanged corpus boots without a single store write and a
 * changed one stamps the superior version - the numbers only grow,
 * the append-only history never rewrites. The drift comparison does
 * not apply here: the pass re-certifies the whole kernel at once, so
 * the certified base is the measurement itself, never a stale
 * fingerprint. Returns the records this boot stamped, in the
 * catalog's order.
 */
export async function stampBuiltinCorpus(options: StampBuiltinCorpusOptions): Promise<readonly FormalismVersionRecord[]> {
  const { store, builtinLayerSources, now, logger } = options;
  logger("DEBUG", "freeze.builtin.enter", { layers: builtinLayerSources.length });
  const space = assembleBuiltinSpace({ builtinLayerSources });
  for (const builtin of builtinLayerSources) {
    for (const verdict of policeAssembly({ space, hostLayer: builtin.name, certifiedFingerprints: {}, logger })) {
      // A corpus the protocol refuses is a loud boot failure, never a
      // silently thinner kernel - the same honesty the catalog's
      // parse refusal speaks.
      throw new Error(`the built-in corpus assembly was refused: ${verdict.code} on ${builtin.name}`);
    }
  }
  const stamped: FormalismVersionRecord[] = [];
  for (const builtin of builtinLayerSources) {
    const tree = space.layers[builtin.name];
    if (tree === undefined) {
      // Unreachable in practice: the assembly compiled this very
      // source; a vanished tree is a loud failure, never a partial
      // stamping.
      throw new Error(`the built-in layer's compiled tree vanished: ${builtin.name}`);
    }
    const fingerprint = measuredFingerprintsOf({ space, layers: [builtin.name] })[builtin.name];
    if (fingerprint === undefined) {
      // Unreachable in practice: the assembly holds the layer's tree, so the measurement answers.
      throw new Error(`the assembled dump was not measured: ${builtin.name}`);
    }
    const previous = await resolveBareName({ store, name: builtin.name });
    if (previous !== null && previous.dumpFingerprint === fingerprint) {
      // Idempotent boot: an unchanged built-in writes nothing, its
      // stamped history stays exactly as the last stamping left it.
      continue;
    }
    const { version } = await stampFormalismVersion({ store, name: builtin.name, source: builtin.source, hostTree: tree, fingerprint, now });
    stamped.push(version);
    logger("DEBUG", "freeze.builtin.stamped", { name: builtin.name, semver: version.semver, fingerprint });
  }
  return stamped;
}
