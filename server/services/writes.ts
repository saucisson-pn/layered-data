import {
  buildLayerOwnershipRecord,
  layerOwnershipStoreKey,
  layerOwnershipToJson,
  parseLayerOwnershipRecord,
  subjectNamespace,
} from "../models/users.ts";
import type { StateStore } from "./ports.ts";
import { asOwnerNamespace, stageLayerAddition, stageLayerEdition } from "./staging.ts";
import type { StagingVerdict } from "./staging.ts";
import type { LayerName } from "../../src/domain/identifiers.ts";
import {
  buildEditorSessionRecord,
  editorSessionStoreKey,
  editorSessionToJson,
  parseEditorSessionRecord,
} from "../models/editorSessions.ts";
import type { EditorSessionRecord } from "../models/editorSessions.ts";
import {
  buildSharedLayerRecord,
  sharedLayerStoreKey,
  sharedLayerToJson,
} from "../models/sharedLayers.ts";
import type { SharedLayerRecord } from "../models/sharedLayers.ts";
import type { FormalismName } from "../../src/domain/formalismNames.ts";

// The write service (issues 29 and 30): the acts of the write path.
// Every act goes through the one StateStore contract, exactly like
// the account service of issue 28 - the durable PostgreSQL store of
// issue 06 serves these records without any change here. Defense in
// depth (original ADR-0103 decision 4): the acts refuse the built-in
// signature themselves and derive the owner namespace from the
// authenticated subject themselves (subjectNamespace), so even a
// caller that skipped the door's judgments cannot publish outside
// its own namespace. The ownership claim is the setIfAbsent atomic
// of the store contract: the first writer of a name owns it, and a
// claim can never silently overwrite an existing record. The claim
// happens only after the staging accepted, so a refused write never
// leaves a claimed-but-empty name behind. The unit of writing is ONE
// complete layer source block per call: the door enforces that the
// source writes exactly the named formalism (a 400), the act's
// contract states the same guarantee for its callers.

/** The outcome of one publish act. */
export type PublishOutcome =
  | { readonly outcome: "written"; readonly created: boolean; readonly record: SharedLayerRecord }
  | { readonly outcome: "owned-by-another"; readonly ownerSubject: string }
  | { readonly outcome: "refused"; readonly verdicts: readonly StagingVerdict[] };

/** The logging port of the write service: the composition root injects the sink. */
export interface WriteLogger {
  (level: "DEBUG", event: string, fields: Record<string, unknown>): void;
}

/** Fields of publishLayer. */
export interface PublishLayerOptions {
  readonly store: StateStore;
  /** The formalism name being claimed or replaced (@owner/name); its grammar and namespace were judged at the door. */
  readonly name: FormalismName;
  /** The complete source block of the formalism, writing exactly this formalism (door-enforced). */
  readonly source: string;
  /** The authenticated account claiming the formalism; the act derives the owner namespace from it. */
  readonly ownerSubject: string;
  /** The claim instant as an ISO 8601 UTC timestamp. */
  readonly now: string;
  /** The built-in signature the act itself refuses to touch. */
  readonly readonlyLayerNames: readonly LayerName[];
  /** The section narration sink, injected by the caller. */
  readonly logger: WriteLogger;
}

/**
 * Publishes one formalism to the shared store under its own
 * @owner/name (issue 30, ADR-0106). The act itself refuses the
 * built-in signature, then refuses a staging outside the caller's own
 * namespace (derived from the owner subject, never trusted from the
 * caller), and only then claims the name atomically: an unowned name
 * is claimed by the caller (the addition path, judged by
 * stageLayerAddition), an own name is replaced (the edition path,
 * judged by stageLayerEdition), another account's name is returned
 * as owned-by-another and nothing is written.
 */
export async function publishLayer(options: PublishLayerOptions): Promise<PublishOutcome> {
  const { store, name, source, ownerSubject, now, readonlyLayerNames, logger } = options;
  logger("DEBUG", "writes.publish.enter", { name, sourceBytes: source.length });
  logger("DEBUG", "writes.publish.builtin_guard", { name });
  // Justification: the parser brands every declared name as a LayerName, so a FormalismName compares against the signature as one; a built-in-occupied claim is a bare built-in name by definition.
  if (readonlyLayerNames.some((builtin) => builtin === (name as string))) {
    return { outcome: "refused", verdicts: [{ code: "built-in-occupied", layer: name as unknown as LayerName }] };
  }
  const staging = stageLayerAddition({ source, ownerNamespace: asOwnerNamespace(subjectNamespace(ownerSubject)), readonlyLayerNames, logger });
  if (!staging.ok) {
    return { outcome: "refused", verdicts: staging.verdicts };
  }
  logger("DEBUG", "writes.publish.atomic_claim", { name });
  const claimed = await store.setIfAbsent({
    key: layerOwnershipStoreKey(name),
    value: layerOwnershipToJson(buildLayerOwnershipRecord({ layerName: name, ownerSubject, ownedSince: now })),
  });
  if (claimed) {
    const record = buildSharedLayerRecord({ name, ownerSubject, source, updatedAt: now });
    await store.set({ key: sharedLayerStoreKey(name), value: sharedLayerToJson(record) });
    return { outcome: "written", created: true, record };
  }
  // The name is owned: only its owner may replace it.
  const ownershipRaw = await store.get(layerOwnershipStoreKey(name));
  if (ownershipRaw === undefined) {
    // Unreachable in practice: the claim just failed, so a record
    // exists; a vanished record is a loud failure, never a silent
    // re-claim.
    throw new Error(`layer ownership record vanished mid-claim: ${name}`);
  }
  const ownership = parseLayerOwnershipRecord(ownershipRaw);
  if (ownership.ownerSubject !== ownerSubject) {
    return { outcome: "owned-by-another", ownerSubject: ownership.ownerSubject };
  }
  logger("DEBUG", "writes.publish.edition", { name });
  const edition = stageLayerEdition({ name, source, ownerNamespace: asOwnerNamespace(subjectNamespace(ownerSubject)), readonlyLayerNames, logger });
  if (!edition.ok) {
    return { outcome: "refused", verdicts: edition.verdicts };
  }
  const record = buildSharedLayerRecord({ name, ownerSubject, source, updatedAt: now });
  await store.set({ key: sharedLayerStoreKey(name), value: sharedLayerToJson(record) });
  return { outcome: "written", created: false, record };
}

/** The outcome of one gesture act. */
export type GestureOutcome =
  | { readonly outcome: "applied"; readonly record: EditorSessionRecord }
  | { readonly outcome: "conflict"; readonly record: EditorSessionRecord }
  | { readonly outcome: "refused"; readonly verdicts: readonly StagingVerdict[] };

/** Fields of applyGesture. */
export interface ApplyGestureOptions {
  readonly store: StateStore;
  /** The account whose session is written; the act derives the owner namespace from it. */
  readonly subject: string;
  /** The drafted formalism's name; the source writes exactly this formalism (door-enforced). */
  readonly name: FormalismName;
  /** The drafted formalism's complete source block. */
  readonly source: string;
  /** The session version the client saw; a stale base is a conflict. */
  readonly baseVersion: number;
  /** The instant of the gesture as an ISO 8601 UTC timestamp. */
  readonly now: string;
  /** The built-in signature the act itself refuses to touch. */
  readonly readonlyLayerNames: readonly LayerName[];
  /** The section narration sink, injected by the caller. */
  readonly logger: WriteLogger;
}

/**
 * Applies one editor-session gesture (original ADR-0110, rebuilt
 * per-user): the staging judges the drafted source against the
 * caller's own namespace (derived from the subject, never trusted
 * from the caller) - the act itself refuses the built-in signature -
 * the session record is loaded under the caller's subject, a stale
 * baseVersion is a conflict carrying the current snapshot, and an
 * accepted gesture replaces the same-name addition and moves the
 * version. A fresh session starts at version 0 with no additions.
 */
export async function applyGesture(options: ApplyGestureOptions): Promise<GestureOutcome> {
  options.logger("DEBUG", "writes.gesture.enter", { name: options.name, sourceBytes: options.source.length });
  const { store, subject, name, source, baseVersion, now, readonlyLayerNames, logger } = options;
  logger("DEBUG", "writes.gesture.edition_guard", { name });
  const staging = stageLayerEdition({ name, source, ownerNamespace: asOwnerNamespace(subjectNamespace(subject)), readonlyLayerNames, logger });
  if (!staging.ok) {
    return { outcome: "refused", verdicts: staging.verdicts };
  }
  const raw = await store.get(editorSessionStoreKey(subject));
  const current: EditorSessionRecord =
    raw === undefined
      ? buildEditorSessionRecord({ subject, version: 0, additions: [], updatedAt: now })
      : parseEditorSessionRecord(raw);
  if (current.version !== baseVersion) {
    return { outcome: "conflict", record: current };
  }
  logger("DEBUG", "writes.gesture.replace_addition", { name });
  const additions = [
    ...current.additions.filter((addition) => addition.name !== name),
    { name, source },
  ];
  const record = buildEditorSessionRecord({
    subject,
    version: current.version + 1,
    additions,
    updatedAt: now,
  });
  await store.set({ key: editorSessionStoreKey(subject), value: editorSessionToJson(record) });
  return { outcome: "applied", record };
}
