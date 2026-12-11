import { parseLanguage } from "../../src/domain/language/parser.ts";
import { isUserFormalismName, splitUserFormalismName } from "../../src/domain/formalismNames.ts";
import type { FormalismName } from "../../src/domain/formalismNames.ts";
import type { LayerName } from "../../src/domain/identifiers.ts";
import type { MessageFact } from "../../src/domain/messages.ts";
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
// 41).

/** The refusal verdicts of the staging protocol, as they travel to the wire. */
export type StagingVerdict =
  | { readonly code: "built-in-occupied"; readonly layer: LayerName }
  | { readonly code: "built-in-edited"; readonly layer: LayerName }
  | { readonly code: "namespace-refused"; readonly layer: LayerName; readonly owner: OwnerNamespace }
  | { readonly code: "source-diagnostic"; readonly diagnostic: MessageFact };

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
  /** The section narration sink, injected by the caller. */
  readonly logger?: StagingLogger;
}

/**
 * Judges a drafted addition: the source is parsed (a diagnostic is a
 * source-diagnostic verdict, one per kernel fact), every claimed
 * layer must be a user formalism of the caller's namespace (a bare
 * claim or a foreign namespace is a namespace-refused verdict), and
 * every claimed name in the built-in signature is refused
 * (built-in-occupied, one verdict per claimed name). The refused
 * staging compiles nothing.
 */
export function stageLayerAddition(options: StageLayerAdditionOptions): StagingOutcome {
  const { source, ownerNamespace, readonlyLayerNames, logger } = options;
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
  /** The section narration sink, injected by the caller. */
  readonly logger?: StagingLogger;
}

/**
 * Judges an edition: a built-in layer never leaves the living
 * context - the built-in-edited refusal comes before anything else
 * is judged. Beyond that guard the edition's source is judged like
 * an addition: the replacement must parse and must stay inside the
 * caller's namespace.
 */
export function stageLayerEdition(options: StageLayerEditionOptions): StagingOutcome {
  const { name, source, ownerNamespace, readonlyLayerNames, logger } = options;
  logger?.("DEBUG", "staging.edition.enter", { name, sourceBytes: source.length });
  // Justification: the parser brands every declared name as a LayerName, so a FormalismName compares against the signature as one; a built-in-edited target is a bare built-in name by definition.
  if (readonlyLayerNames.some((builtin) => builtin === (name as string))) {
    return { ok: false, verdicts: [{ code: "built-in-edited", layer: name as unknown as LayerName }] };
  }
  return stageLayerAddition({ source, ownerNamespace, readonlyLayerNames, ...(logger === undefined ? {} : { logger }) });
}
