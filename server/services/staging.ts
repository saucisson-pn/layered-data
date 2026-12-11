import { parseLanguage } from "../../src/domain/language/parser.ts";
import { fact } from "../../src/domain/messages.ts";
import type { MessageFact } from "../../src/domain/messages.ts";
import { isLayerName } from "../models/layers.ts";
import type { LayerName } from "../models/layers.ts";
/** The logging port of the service: the composition root injects the sink. */
export interface StagingLogger {
  (level: "DEBUG", event: string, fields: Record<string, unknown>): void;
}

// The staging and edition protocol (issue 29, original ADR-0103
// rebuilt): the mutation protocols carry the built-in signature
// themselves and refuse it - the rule lives in the route, not in the
// caller's memory. stageLayerAddition parses a drafted source block
// and refuses every claimed built-in name (built-in-occupied, one
// verdict per claimed name); stageLayerEdition refuses an edition
// aimed at a built-in layer before anything is judged
// (built-in-edited). The readonlyLayerNames parameter is REQUIRED:
// whoever calls the protocol hands it the built-in signature
// explicitly, so the refusal cannot be forgotten by a caller. The
// parse surface is total (kernel item 14): a source that does not
// parse is refused through source-diagnostic verdicts carrying the
// kernel facts, never an exception. The protocol judges nothing else
// here - the full tribunal over the assembled space lands with the
// generation loop (issue 54) and the streamed validation (issue 41);
// what is born here is the built-in signature and nothing may
// bypass it.

/** The refusal verdicts of the staging protocol, as they travel to the wire. */
export type StagingVerdict =
  | { readonly code: "built-in-occupied"; readonly layer: LayerName }
  | { readonly code: "built-in-edited"; readonly layer: LayerName }
  | { readonly code: "source-diagnostic"; readonly diagnostic: MessageFact };

/** The verdict of one staging: the claimed names, or the refusals. */
export type StagingOutcome =
  | { readonly ok: true; readonly claimedNames: readonly LayerName[] }
  | { readonly ok: false; readonly verdicts: readonly StagingVerdict[] };

/** Fields of stageLayerAddition. */
export interface StageLayerAdditionOptions {
  /** The drafted source block: one or more complete layer definitions. */
  readonly source: string;
  /** The built-in signature the protocol itself refuses to touch. */
  readonly readonlyLayerNames: readonly LayerName[];
  /** The section narration sink, injected by the caller. */
  readonly logger?: StagingLogger;
}

/**
 * Judges a drafted addition: the source is parsed (a diagnostic is a
 * source-diagnostic verdict, one per kernel fact) and every claimed
 * name in the built-in signature is refused, one built-in-occupied
 * verdict per claimed name. The refused staging compiles nothing.
 */
export function stageLayerAddition(options: StageLayerAdditionOptions): StagingOutcome {
  const { source, readonlyLayerNames, logger } = options;
  logger?.("DEBUG", "staging.addition.enter", { sourceBytes: source.length, protectedCount: readonlyLayerNames.length });
  const parsed = parseLanguage({ source });
  const verdicts: StagingVerdict[] = [];
  for (const diagnostic of parsed.diagnostics) {
    verdicts.push({ code: "source-diagnostic", diagnostic });
  }
  const claimedNames: LayerName[] = [];
  for (const layer of parsed.layers) {
    if (!isLayerName(layer.name)) {
      verdicts.push({ code: "source-diagnostic", diagnostic: fact({ code: "invalid-layer-name", parameters: { name: layer.name } }) });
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
  /** The name of the layer the edition aims at. */
  readonly name: LayerName;
  /** The edited source block that would replace the layer. */
  readonly source: string;
  /** The built-in signature the protocol itself refuses to touch. */
  readonly readonlyLayerNames: readonly LayerName[];
  /** The section narration sink, injected by the caller. */
  readonly logger?: StagingLogger;
}

/**
 * Judges an edition: a built-in layer never leaves the living
 * context - the built-in-edited refusal comes before anything else
 * is judged. Beyond that guard the edition's source is judged like
 * an addition (the replacement must parse and must not claim any
 * built-in name).
 */
export function stageLayerEdition(options: StageLayerEditionOptions): StagingOutcome {
  const { name, source, readonlyLayerNames, logger } = options;
  logger?.("DEBUG", "staging.edition.enter", { name, sourceBytes: source.length });
  if (readonlyLayerNames.includes(name)) {
    return { ok: false, verdicts: [{ code: "built-in-edited", layer: name }] };
  }
  return stageLayerAddition({ source, readonlyLayerNames, ...(logger === undefined ? {} : { logger }) });
}
