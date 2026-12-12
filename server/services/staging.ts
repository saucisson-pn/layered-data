import { parseLanguage } from "../../src/domain/language/parser.ts";
import { asFormalismName, isUserFormalismName, splitUserFormalismName } from "../../src/domain/formalismNames.ts";
import type { FormalismName } from "../../src/domain/formalismNames.ts";
import type { LayerName } from "../../src/domain/identifiers.ts";
import type { MessageFact } from "../../src/domain/messages.ts";
import type { Space } from "../../src/domain/space.ts";
import {
  closureMajorCycles,
  conflictPathsInClosure,
  detectDrift,
  layerClosurePaths,
  measuredFingerprintsOf,
} from "../../src/domain/versioning.ts";
/** The logging port of the service: the composition root injects the sink. */
export interface StagingLogger {
  (level: "DEBUG", event: string, fields: Record<string, unknown>): void;
}

/** The owner namespace of an account: one bare identifier segment (the account slug), branded at this boundary. */
export type OwnerNamespace = string & { readonly brand: "OwnerNamespace" };

/**
 * Brands an owner namespace at the staging boundary. The only producer
 * is subjectNamespace, whose store slug is grammar-writable by
 * construction, so the brand is acquired here, never by accident.
 */
export function asOwnerNamespace(value: string): OwnerNamespace {
  return value as OwnerNamespace;
}

// The staging and edition protocol (issues 29 and 30, original
// ADR-0103 rebuilt, ADR-0106): the mutation protocols carry their
// refusals themselves - the rule lives in the protocol, not in the
// caller's memory. Every layer staged for the user space is a user
// formalism `@owner/name` (ADR-0106): a bare claim is refused with
// the dedicated namespace-refused verdict - the bare-name space is
// the kernel's alone, the end of built-in shadowing is structural
// (ADR-0105's accounts own disjoint namespaces) and the verdict is
// the guard that keeps it so (original issue #144, in the spirit of
// bedrock-occupied). A claim on another owner's namespace is refused
// the same way. The built-in signature stays a REQUIRED parameter and
// the built-in-occupied / built-in-edited refusals stay wired
// (defense in depth, original ADR-0103 decision 4): a namespaced
// claim can never equal a bare built-in name, but the protocols
// refuse the signature anyway so no future caller can forget it.
// The parse surface is total (kernel item 14): a source that does
// not parse is refused through source-diagnostic verdicts carrying
// the kernel facts, never an exception. The protocol judges nothing
// else here - the full tribunal over the assembled space lands with
// the generation loop (issue 54) and the streamed validation (issue
// 41). The assembly verdicts of the versioning policy (issue 34,
// ADR-0108 draft rules 3 to 5, the desugaring gate the original's
// ADR-0116 rule 5 names) extend the protocol's vocabulary here: the
// diamond, the major cycle and the drift are refusals of the same
// protocol, judged by policeAssembly over the assembled space - the
// freeze (issue 36) and the release path (issue 37) are the doors
// that assemble and call it. The freeze's own guard (issue 36,
// original #156 over ADR-0116, ADR-0103's pattern generalized) rides
// the same signature discipline as the built-in pair: the protocols
// carry the FROZEN signature explicitly and refuse a claim on a
// frozen formalism's name themselves - the formalism-frozen verdict,
// never a bare 403 - and the way out the verdict points to is the
// fork into the next version, whose level the workshop's classifier
// computes (original #157).

/** The refusal verdicts of the staging protocol, as they travel to the wire. */
export type StagingVerdict =
  | { readonly code: "built-in-occupied"; readonly layer: LayerName }
  | { readonly code: "built-in-edited"; readonly layer: LayerName }
  | { readonly code: "namespace-refused"; readonly layer: LayerName; readonly owner: OwnerNamespace }
  | { readonly code: "source-diagnostic"; readonly diagnostic: MessageFact }
  | { readonly code: "version-conflict"; readonly formalism: FormalismName; readonly majors: readonly number[]; readonly paths: readonly (readonly string[])[] }
  | { readonly code: "major-cycle"; readonly path: readonly string[] }
  | { readonly code: "drift"; readonly assembly: LayerName; readonly dependency: FormalismName; readonly previousFingerprint: string; readonly currentFingerprint: string }
  | { readonly code: "formalism-frozen"; readonly layer: LayerName };

/** The verdict of one staging: the claimed names, or the refusals. */
export type StagingOutcome =
  | { readonly ok: true; readonly claimedNames: readonly FormalismName[] }
  | { readonly ok: false; readonly verdicts: readonly StagingVerdict[] };

/** Fields of stageLayerAddition. */
export interface StageLayerAdditionOptions {
  /** The drafted source block: one or more complete layer definitions. */
  readonly source: string;
  /**
   * The owner namespace every claimed formalism must live under
   * (ADR-0106): `@ownerNamespace/name`, nothing else. The quarry
   * never claims a bare name and never claims another account's
   * namespace.
   */
  readonly ownerNamespace: OwnerNamespace;
  /** The built-in signature the protocol itself refuses to touch. */
  readonly readonlyLayerNames: readonly LayerName[];
  /**
   * The frozen signature (issue 36, original #156): the formalism
   * names whose record the freeze made read-only. A claim on one of
   * their names is refused with the formalism-frozen verdict - the
   * way out is the fork into the next version, never a rewrite. The
   * signature travels explicitly, exactly like the built-in one, so
   * no caller can forget it.
   */
  readonly frozenFormalismNames: readonly FormalismName[];
  /** The section narration sink, injected by the caller. */
  readonly logger?: StagingLogger;
}

/**
 * Judges a drafted addition: the source is parsed (a diagnostic is a
 * source-diagnostic verdict, one per kernel fact), every claimed
 * layer must be a user formalism of the caller's namespace (a bare
 * claim or a foreign namespace is a namespace-refused verdict), every
 * claimed name in the built-in signature is refused
 * (built-in-occupied, one verdict per claimed name), and every
 * claimed name in the frozen signature is refused
 * (formalism-frozen, one verdict per claimed name - the freeze made
 * it read-only, the fork is the way out). The refused staging
 * compiles nothing.
 */
export function stageLayerAddition(options: StageLayerAdditionOptions): StagingOutcome {
  const { source, ownerNamespace, readonlyLayerNames, frozenFormalismNames, logger } = options;
  logger?.("DEBUG", "staging.addition.enter", { sourceBytes: source.length, ownerNamespace, protectedCount: readonlyLayerNames.length });
  const parsed = parseLanguage({ source });
  const verdicts: StagingVerdict[] = [];
  for (const diagnostic of parsed.diagnostics) {
    verdicts.push({ code: "source-diagnostic", diagnostic });
  }
  const claimedNames: FormalismName[] = [];
  for (const layer of parsed.layers) {
    // Justification: the parser brands every declared name as a LayerName, so the verdict carries it as one.
    if (!isUserFormalismName(layer.name)) {
      verdicts.push({ code: "namespace-refused", layer: layer.name, owner: ownerNamespace });
      continue;
    }
    const segments = splitUserFormalismName(layer.name);
    if (segments === null || segments.owner !== ownerNamespace) {
      verdicts.push({ code: "namespace-refused", layer: layer.name, owner: ownerNamespace });
      continue;
    }
    claimedNames.push(layer.name);
    if (readonlyLayerNames.includes(layer.name)) {
      verdicts.push({ code: "built-in-occupied", layer: layer.name });
    }
    if (frozenFormalismNames.includes(asFormalismName(layer.name))) {
      verdicts.push({ code: "formalism-frozen", layer: layer.name });
    }
  }
  if (verdicts.length > 0) {
    return { ok: false, verdicts };
  }
  return { ok: true, claimedNames };
}

/** Fields of stageLayerEdition. */
export interface StageLayerEditionOptions {
  /** The name of the formalism the edition aims at (@owner/name). */
  readonly name: FormalismName;
  /** The edited source block that would replace the formalism. */
  readonly source: string;
  /** The owner namespace the edition must stay inside. */
  readonly ownerNamespace: OwnerNamespace;
  /** The built-in signature the protocol itself refuses to touch. */
  readonly readonlyLayerNames: readonly LayerName[];
  /** The frozen signature (issue 36): an edition aimed at a frozen formalism's name is refused before anything else is judged. */
  readonly frozenFormalismNames: readonly FormalismName[];
  /** The section narration sink, injected by the caller. */
  readonly logger?: StagingLogger;
}

/**
 * Judges an edition: a built-in layer never leaves the living
 * context - the built-in-edited refusal comes before anything else
 * is judged - and a frozen formalism is edited only through the
 * fork: an edition aimed at its name is refused with the
 * formalism-frozen verdict, pointing at the superior version whose
 * level the classifier computes (issue 36, original #157). Beyond
 * those guards the edition's source is judged like an addition: the
 * replacement must parse and must stay inside the caller's namespace.
 */
export function stageLayerEdition(options: StageLayerEditionOptions): StagingOutcome {
  const { name, source, ownerNamespace, readonlyLayerNames, frozenFormalismNames, logger } = options;
  logger?.("DEBUG", "staging.edition.enter", { name, sourceBytes: source.length });
  // Justification: the parser brands every declared name as a LayerName, so a FormalismName compares against the signature as one; a built-in-edited target is a bare built-in name by definition.
  if (readonlyLayerNames.some((builtin) => builtin === (name as string))) {
    return { ok: false, verdicts: [{ code: "built-in-edited", layer: name as unknown as LayerName }] };
  }
  if (frozenFormalismNames.includes(name)) {
    return { ok: false, verdicts: [{ code: "formalism-frozen", layer: name as unknown as LayerName }] };
  }
  return stageLayerAddition({ source, ownerNamespace, readonlyLayerNames, frozenFormalismNames, ...(logger === undefined ? {} : { logger }) });
}

/** Fields of policeAssembly. */
export interface PoliceAssemblyOptions {
  /** The assembled space: the host's tree and the resolved trees of everything its closure reaches. */
  readonly space: Space;
  /** The host layer the assembly is policed for - the verdicts speak its closure. */
  readonly hostLayer: LayerName;
  /**
   * The certified fingerprints the host's certification recorded,
   * dependency name to fingerprint (ADR-0108 draft rule 4): the
   * assembly measures the same dependencies again and a divergence
   * is a drift verdict, the required re-certification made visible.
   */
  readonly certifiedFingerprints: Readonly<Record<string, string>>;
  /** The section narration sink, injected by the caller. */
  readonly logger?: StagingLogger;
}

/**
 * Judges an assembled space at the desugaring gate (issue 34,
 * ADR-0108 draft rules 3 to 5): a diamond with divergent majors is a
 * version-conflict verdict naming the formalism, the majors and
 * both diamond paths; a cycle of the major graph is a major-cycle
 * verdict carrying the label chain; a dependency whose measured dump
 * no longer matches its certified fingerprint is a drift verdict
 * naming both fingerprints. A clean assembly answers no verdicts -
 * the empty list is the protocol's accept, the same vocabulary the
 * staging verdicts always spoke.
 */
export function policeAssembly(options: PoliceAssemblyOptions): readonly StagingVerdict[] {
  const { space, hostLayer, certifiedFingerprints, logger } = options;
  logger?.("DEBUG", "staging.assembly.enter", {
    host: hostLayer,
    layerCount: Object.keys(space.layers).length,
    certifiedCount: Object.keys(certifiedFingerprints).length,
  });
  const verdicts: StagingVerdict[] = [];
  for (const conflict of conflictPathsInClosure({ space, layer: hostLayer })) {
    verdicts.push({ code: "version-conflict", formalism: conflict.formalism, majors: conflict.majors, paths: conflict.paths });
  }
  for (const cycle of closureMajorCycles({ space, layer: hostLayer })) {
    verdicts.push({ code: "major-cycle", path: cycle.path });
  }
  const closure = layerClosurePaths({ space, layer: hostLayer });
  const measured = measuredFingerprintsOf({ space, layers: closure.map((entry) => entry.name) });
  for (const drift of detectDrift({ certified: certifiedFingerprints, measured, assembly: hostLayer })) {
    verdicts.push({
      code: "drift",
      assembly: drift.assembly,
      dependency: drift.dependency,
      previousFingerprint: drift.previousFingerprint,
      currentFingerprint: drift.currentFingerprint,
    });
  }
  logger?.("DEBUG", "staging.assembly.exit", { host: hostLayer, verdictCount: verdicts.length });
  return verdicts;
}
