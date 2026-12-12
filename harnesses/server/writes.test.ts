import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createMemoryStore } from "../../server/infrastructure/store/memory.ts";
import { applyGesture, publishLayer, setLayerVisibility } from "../../server/services/writes.ts";
import { freezeFormalism } from "../../server/services/freeze.ts";
import { stagingVerdictsToJson } from "../../server/infrastructure/routes/writes.ts";
import { asOwnerNamespace } from "../../server/services/staging.ts";
import { layerOwnershipStoreKey } from "../../server/models/users.ts";
import { sharedLayerStoreKey } from "../../server/models/sharedLayers.ts";
import { editorSessionStoreKey, parseEditorSessionRecord } from "../../server/models/editorSessions.ts";
import { parseSharedLayerRecord } from "../../server/models/sharedLayers.ts";
import { InvalidEditorSessionRecordError, InvalidSharedLayerRecordError } from "../../server/models/errors.ts";
import { asLayerName } from "../../src/domain/identifiers.ts";
import type { LayerName } from "../../src/domain/identifiers.ts";
import { asFormalismName, splitUserFormalismName, userFormalismName } from "../../src/domain/formalismNames.ts";

// Anchor tests of the write acts (issues 29 and 30): the ownership
// claim is the setIfAbsent atomic (the first writer of a name owns
// it), a refused staging never leaves a claimed-but-empty name
// behind, the act itself refuses the built-in signature (defense in
// depth, original ADR-0103 decision 4), the act derives the owner
// namespace from the authenticated subject itself so a source writing
// outside the caller's namespace is refused (ADR-0106), and the
// session gesture moves the version under its optimistic base. All
// over a real in-memory StateStore, the same contract the durable
// store implements.

/** The fixed instant of the store writes, so records are comparable. */
const NOW = "2026-12-11T15:00:00.000Z";

/** The built-in signature of the tests (synthetic where namespaced, see below). */
const READONLY_LAYER_NAMES: readonly LayerName[] = [asLayerName("alpha"), asLayerName("record")];

const NOOP_LOGGER: (level: "DEBUG", event: string, fields: Record<string, unknown>) => void = () => {};

/** The formalism names of the tests, composed the one legal way. */
const ALICE_LAYER = userFormalismName({ owner: "alice", layer: "my-layer" });
const BOB_LAYER = userFormalismName({ owner: "bob", layer: "my-layer" });
const ALICE_DRAFT_ONE = userFormalismName({ owner: "alice", layer: "draft-one" });
const ALICE_DRAFT_TWO = userFormalismName({ owner: "alice", layer: "draft-two" });

/**
 * A source block that writes exactly one well-formed layer: the
 * declaration carries the full formalism name (`@owner/name` for a
 * user formalism), the specification member carries the name segment
 * alone, the way the built-in corpus writes its bare names.
 */
function layerSource(formalismName: string): string {
  const segments = splitUserFormalismName(formalismName);
  const member = segments === null ? formalismName : segments.layer;
  return `layer ${formalismName}\n  specification\n    ${member}\n      abstract answer\n`;
}

void describe("the write acts (issues 29 and 30)", () => {
  void describe("publishLayer", () => {
    void it("claims an unowned formalism atomically and writes the layer record", async () => {
      const store = createMemoryStore();
      const outcome = await publishLayer({
        store,
        name: ALICE_LAYER,
        source: layerSource("@alice/my-layer"),
        ownerSubject: "alice",
        now: NOW,
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      assert.equal(outcome.outcome, "written");
      // Justification: the outcome check above narrowed the union.
      assert.equal((outcome as { created: boolean }).created, true);
      const ownership = await store.get(layerOwnershipStoreKey("@alice/my-layer"));
      assert.ok(ownership !== undefined);
      const record = await store.get(sharedLayerStoreKey(ALICE_LAYER));
      assert.ok(record !== undefined);
    });

    void it("lets the owner replace the formalism without a new claim", async () => {
      const store = createMemoryStore();
      const first = await publishLayer({
        store,
        name: ALICE_LAYER,
        source: layerSource("@alice/my-layer"),
        ownerSubject: "alice",
        now: NOW,
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      assert.equal(first.outcome, "written");
      const second = await publishLayer({
        store,
        name: ALICE_LAYER,
        source: layerSource("@alice/my-layer"),
        ownerSubject: "alice",
        now: "2026-12-11T15:01:00.000Z",
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      assert.equal(second.outcome, "written");
      // Justification: the outcome check above narrowed the union.
      const written = second as { created: boolean; record: { updatedAt: string; status: string } };
      assert.equal(written.created, false);
      assert.equal(written.record.updatedAt, "2026-12-11T15:01:00.000Z");
      assert.equal(written.record.status, "draft");
    });

    void it("refuses another account's formalism and writes nothing", async () => {
      const store = createMemoryStore();
      await publishLayer({
        store,
        name: ALICE_LAYER,
        source: layerSource("@alice/my-layer"),
        ownerSubject: "alice",
        now: NOW,
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      // A mis-wired caller: bob asks for alice's formalism while his
      // source stays inside his own namespace (the act's contract
      // says the source writes the named formalism; the act itself
      // judges only the namespace, so this pin keeps the last door
      // honest). The staging passes for bob, the claim does not.
      const outcome = await publishLayer({
        store,
        name: ALICE_LAYER,
        source: layerSource("@bob/other"),
        ownerSubject: "bob",
        now: NOW,
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      assert.equal(outcome.outcome, "owned-by-another");
      // Justification: the outcome check above narrowed the union.
      assert.equal((outcome as { ownerSubject: string }).ownerSubject, "alice");
      const ownership = await store.get(layerOwnershipStoreKey("@alice/my-layer"));
      assert.ok(ownership !== undefined);
      const record = await store.get(sharedLayerStoreKey(ALICE_LAYER));
      assert.ok(record !== undefined);
    });

    void it("refuses the built-in signature itself, whatever the caller judged (defense in depth)", async () => {
      const store = createMemoryStore();
      const outcome = await publishLayer({
        store,
        name: ALICE_LAYER,
        source: layerSource("@alice/my-layer"),
        ownerSubject: "alice",
        now: NOW,
        // Synthetic signature on purpose: after ADR-0106 a wired
        // built-in is bare and can never equal a namespaced claim;
        // the act still refuses the signature (original ADR-0103
        // decision 4) and this pin keeps that refusal honest.
        readonlyLayerNames: [asLayerName("@alice/my-layer")],
        logger: NOOP_LOGGER,
      });
      assert.equal(outcome.outcome, "refused");
      // Justification: the outcome check above narrowed the union.
      const verdicts = (outcome as { verdicts: readonly { code: string; layer?: string }[] }).verdicts;
      assert.deepEqual(verdicts.map((verdict) => verdict.code), ["built-in-occupied"]);
      // The act never wrote: no claim, no record.
      assert.equal(await store.get(layerOwnershipStoreKey("@alice/my-layer")), undefined);
      assert.equal(await store.get(sharedLayerStoreKey(ALICE_LAYER)), undefined);
    });

    void it("refuses a source claiming a bare name, outside any namespace (ADR-0106)", async () => {
      const store = createMemoryStore();
      const outcome = await publishLayer({
        store,
        name: ALICE_LAYER,
        source: layerSource("my-layer"),
        ownerSubject: "alice",
        now: NOW,
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      assert.equal(outcome.outcome, "refused");
      // Justification: the outcome check above narrowed the union.
      const verdicts = (outcome as { verdicts: readonly { code: string }[] }).verdicts;
      assert.deepEqual(verdicts.map((verdict) => verdict.code), ["namespace-refused"]);
      assert.equal(await store.get(layerOwnershipStoreKey("@alice/my-layer")), undefined);
      assert.equal(await store.get(sharedLayerStoreKey(ALICE_LAYER)), undefined);
    });

    void it("never leaves a claimed-but-empty name behind a refused staging", async () => {
      const store = createMemoryStore();
      const outcome = await publishLayer({
        store,
        name: ALICE_LAYER,
        source: "layer\n",
        ownerSubject: "alice",
        now: NOW,
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      assert.equal(outcome.outcome, "refused");
      assert.equal(await store.get(layerOwnershipStoreKey("@alice/my-layer")), undefined);
      assert.equal(await store.get(sharedLayerStoreKey(ALICE_LAYER)), undefined);
    });

    void it("publishes a fresh formalism as private and keeps the visibility across the owner's replacement", async () => {
      const store = createMemoryStore();
      const publishOptions = {
        store,
        name: ALICE_LAYER,
        source: layerSource("@alice/my-layer"),
        ownerSubject: "alice",
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      };
      const fresh = await publishLayer({ ...publishOptions, now: NOW });
      assert.equal(fresh.outcome, "written");
      // Justification: the outcome check above narrowed the union.
      assert.equal((fresh as { record: { visibility: string } }).record.visibility, "private");
      const moved = await setLayerVisibility({
        store,
        name: ALICE_LAYER,
        visibility: "public",
        ownerSubject: "alice",
        now: "2026-12-11T15:00:30.000Z",
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      assert.equal(moved.outcome, "updated");
      const replaced = await publishLayer({ ...publishOptions, now: "2026-12-11T15:01:00.000Z" });
      assert.equal(replaced.outcome, "written");
      // Justification: the outcome checks above narrowed the union.
      const written = replaced as { created: boolean; record: { visibility: string; updatedAt: string } };
      assert.equal(written.created, false);
      // An edit never silently un-shares a formalism: the replacement
      // carries the owned record's visibility forward (issue 31).
      assert.equal(written.record.visibility, "public");
      assert.equal(written.record.updatedAt, "2026-12-11T15:01:00.000Z");
      const stored = await store.get(sharedLayerStoreKey(ALICE_LAYER));
      assert.ok(stored !== undefined);
      assert.equal(parseSharedLayerRecord(stored).visibility, "public");
    });
  });

  void describe("setLayerVisibility", () => {
    void it("answers an unclaimed name with unclaimed and writes nothing", async () => {
      const store = createMemoryStore();
      const outcome = await setLayerVisibility({
        store,
        name: ALICE_LAYER,
        visibility: "public",
        ownerSubject: "alice",
        now: NOW,
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      assert.equal(outcome.outcome, "unclaimed");
      assert.equal(await store.get(sharedLayerStoreKey(ALICE_LAYER)), undefined);
    });

    void it("moves only the owner's formalism, keeping its status and source", async () => {
      const store = createMemoryStore();
      await publishLayer({
        store,
        name: ALICE_LAYER,
        source: layerSource("@alice/my-layer"),
        ownerSubject: "alice",
        now: NOW,
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      const outcome = await setLayerVisibility({
        store,
        name: ALICE_LAYER,
        visibility: "public",
        ownerSubject: "alice",
        now: "2026-12-11T15:02:00.000Z",
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      assert.equal(outcome.outcome, "updated");
      // Justification: the outcome check above narrowed the union.
      const moved = (outcome as { record: { status: string; visibility: string; source: string; updatedAt: string } }).record;
      assert.equal(moved.status, "draft");
      assert.equal(moved.visibility, "public");
      assert.equal(moved.source, layerSource("@alice/my-layer"));
      assert.equal(moved.updatedAt, "2026-12-11T15:02:00.000Z");
      // The move is idempotent in both directions: private again.
      const back = await setLayerVisibility({
        store,
        name: ALICE_LAYER,
        visibility: "private",
        ownerSubject: "alice",
        now: "2026-12-11T15:03:00.000Z",
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      assert.equal(back.outcome, "updated");
      // Justification: the outcome check above narrowed the union.
      assert.equal((back as { record: { visibility: string } }).record.visibility, "private");
    });

    void it("refuses the visibility of another account's formalism and writes nothing", async () => {
      const store = createMemoryStore();
      await publishLayer({
        store,
        name: ALICE_LAYER,
        source: layerSource("@alice/my-layer"),
        ownerSubject: "alice",
        now: NOW,
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      const outcome = await setLayerVisibility({
        store,
        name: ALICE_LAYER,
        visibility: "public",
        ownerSubject: "bob",
        now: NOW,
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      assert.equal(outcome.outcome, "owned-by-another");
      // Justification: the outcome check above narrowed the union.
      assert.equal((outcome as { ownerSubject: string }).ownerSubject, "alice");
      const stored = await store.get(sharedLayerStoreKey(ALICE_LAYER));
      assert.ok(stored !== undefined);
      // Nothing moved: the record stays a private draft.
      const record = parseSharedLayerRecord(stored);
      assert.equal(record.visibility, "private");
      assert.equal(record.updatedAt, NOW);
    });
  });

  void describe("applyGesture", () => {
    void it("starts a fresh session at version 0 and applies the first gesture", async () => {
      const store = createMemoryStore();
      const outcome = await applyGesture({
        store,
        subject: "alice",
        name: ALICE_DRAFT_ONE,
        source: layerSource("@alice/draft-one"),
        baseVersion: 0,
        now: NOW,
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      assert.equal(outcome.outcome, "applied");
      // Justification: the outcome check above narrowed the union.
      const record = (outcome as { record: { version: number; additions: readonly { name: string }[] } }).record;
      assert.equal(record.version, 1);
      assert.deepEqual(record.additions.map((addition) => addition.name), ["@alice/draft-one"]);
      const stored = await store.get(editorSessionStoreKey("alice"));
      assert.ok(stored !== undefined);
    });

    void it("replaces the same-name addition and keeps the others", async () => {
      const store = createMemoryStore();
      await applyGesture({
        store,
        subject: "alice",
        name: ALICE_DRAFT_ONE,
        source: layerSource("@alice/draft-one"),
        baseVersion: 0,
        now: NOW,
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      await applyGesture({
        store,
        subject: "alice",
        name: ALICE_DRAFT_TWO,
        source: layerSource("@alice/draft-two"),
        baseVersion: 1,
        now: NOW,
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      const outcome = await applyGesture({
        store,
        subject: "alice",
        name: ALICE_DRAFT_ONE,
        source: layerSource("@alice/draft-one"),
        baseVersion: 2,
        now: NOW,
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      assert.equal(outcome.outcome, "applied");
      // Justification: the outcome check above narrowed the union.
      const record = (outcome as { record: { version: number; additions: readonly { name: string }[] } }).record;
      assert.equal(record.version, 3);
      assert.deepEqual(record.additions.map((addition) => addition.name), ["@alice/draft-two", "@alice/draft-one"]);
    });

    void it("answers a stale base with a conflict carrying the current snapshot", async () => {
      const store = createMemoryStore();
      await applyGesture({
        store,
        subject: "alice",
        name: ALICE_DRAFT_ONE,
        source: layerSource("@alice/draft-one"),
        baseVersion: 0,
        now: NOW,
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      const outcome = await applyGesture({
        store,
        subject: "alice",
        name: ALICE_DRAFT_TWO,
        source: layerSource("@alice/draft-two"),
        baseVersion: 0,
        now: NOW,
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      assert.equal(outcome.outcome, "conflict");
      // Justification: the outcome check above narrowed the union.
      const record = (outcome as { record: { version: number } }).record;
      assert.equal(record.version, 1);
      // The session record did not move: the stale base conflicts again.
      const outcomeAgain = await applyGesture({
        store,
        subject: "alice",
        name: ALICE_DRAFT_TWO,
        source: layerSource("@alice/draft-two"),
        baseVersion: 0,
        now: NOW,
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      assert.equal(outcomeAgain.outcome, "conflict");
    });

    void it("refuses a gesture aimed at a signature name (defense in depth)", async () => {
      const store = createMemoryStore();
      const outcome = await applyGesture({
        store,
        subject: "alice",
        name: ALICE_LAYER,
        source: layerSource("@alice/my-layer"),
        baseVersion: 0,
        now: NOW,
        // Synthetic signature, same as the publish pin.
        readonlyLayerNames: [asLayerName("@alice/my-layer")],
        logger: NOOP_LOGGER,
      });
      assert.equal(outcome.outcome, "refused");
      // Justification: the outcome check above narrowed the union.
      const verdicts = (outcome as { verdicts: readonly { code: string }[] }).verdicts;
      assert.deepEqual(verdicts.map((verdict) => verdict.code), ["built-in-edited"]);
      assert.equal(await store.get(editorSessionStoreKey("alice")), undefined);
    });

    void it("refuses a gesture whose source claims another namespace", async () => {
      const store = createMemoryStore();
      const outcome = await applyGesture({
        store,
        subject: "alice",
        name: ALICE_DRAFT_ONE,
        source: layerSource("@bob/draft-one"),
        baseVersion: 0,
        now: NOW,
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      assert.equal(outcome.outcome, "refused");
      // Justification: the outcome check above narrowed the union.
      const verdicts = (outcome as { verdicts: readonly { code: string }[] }).verdicts;
      assert.deepEqual(verdicts.map((verdict) => verdict.code), ["namespace-refused"]);
      assert.equal(await store.get(editorSessionStoreKey("alice")), undefined);
    });

    void it("keeps one session per subject, never shared", async () => {
      const store = createMemoryStore();
      await applyGesture({
        store,
        subject: "alice",
        name: ALICE_DRAFT_ONE,
        source: layerSource("@alice/draft-one"),
        baseVersion: 0,
        now: NOW,
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      const bobOutcome = await applyGesture({
        store,
        subject: "bob",
        name: BOB_LAYER,
        source: layerSource("@bob/my-layer"),
        baseVersion: 0,
        now: NOW,
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      assert.equal(bobOutcome.outcome, "applied");
      // Justification: the outcome check above narrowed the union.
      const record = (bobOutcome as { record: { version: number; additions: readonly { name: string }[] } }).record;
      assert.equal(record.version, 1);
      assert.deepEqual(record.additions.map((addition) => addition.name), ["@bob/my-layer"]);
      const aliceSession = await store.get(editorSessionStoreKey("alice"));
      assert.ok(aliceSession !== undefined);
      const aliceParsed = parseEditorSessionRecord(aliceSession);
      assert.deepEqual(aliceParsed.additions.map((addition) => addition.name), ["@alice/draft-one"]);
    });
  });

  void describe("the frozen signature's defense in depth (issue 36)", () => {
    /** Publishes and freezes alice's formalism, the fixture the refusals build on. */
    async function publishAndFreeze(options: {
      readonly store: ReturnType<typeof createMemoryStore>;
    }): Promise<void> {
      const published = await publishLayer({
        store: options.store,
        name: ALICE_LAYER,
        source: layerSource("@alice/my-layer"),
        ownerSubject: "alice",
        now: NOW,
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      assert.equal(published.outcome, "written");
      const frozen = await freezeFormalism({
        store: options.store,
        name: ALICE_LAYER,
        ownerSubject: "alice",
        now: NOW,
        readonlyLayerNames: READONLY_LAYER_NAMES,
        builtinLayerSources: [],
        logger: NOOP_LOGGER,
      });
      assert.equal(frozen.outcome, "frozen");
    }

    void it("refuses an edition of a frozen formalism through publishLayer - the fork is the way out", async () => {
      const store = createMemoryStore();
      await publishAndFreeze({ store });
      const outcome = await publishLayer({
        store,
        name: ALICE_LAYER,
        source: layerSource("@alice/my-layer"),
        ownerSubject: "alice",
        now: NOW,
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      assert.equal(outcome.outcome, "refused");
      // Justification: the outcome check above narrowed the union.
      const verdicts = (outcome as { verdicts: readonly { code: string; layer?: string }[] }).verdicts;
      assert.deepEqual(verdicts.map((verdict) => verdict.code), ["formalism-frozen"]);
      assert.equal(verdicts[0]?.layer, ALICE_LAYER);
      // The refused edition left the record frozen, source untouched.
      const raw = await store.get(sharedLayerStoreKey(ALICE_LAYER));
      assert.ok(raw !== undefined);
      assert.equal(parseSharedLayerRecord(raw).status, "frozen");
    });

    void it("refuses a gesture aimed at a frozen formalism the same way", async () => {
      const store = createMemoryStore();
      await publishAndFreeze({ store });
      const outcome = await applyGesture({
        store,
        subject: "alice",
        name: ALICE_LAYER,
        source: layerSource("@alice/my-layer"),
        baseVersion: 0,
        now: NOW,
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      assert.equal(outcome.outcome, "refused");
      // Justification: the outcome check above narrowed the union.
      const verdicts = (outcome as { verdicts: readonly { code: string }[] }).verdicts;
      assert.deepEqual(verdicts.map((verdict) => verdict.code), ["formalism-frozen"]);
      // The refused gesture created no session.
      assert.equal(await store.get(editorSessionStoreKey("alice")), undefined);
    });
  });

  void describe("the record contracts' version 1 and 2 read paths (issues 30 and 31)", () => {
    void it("reads a version 1 shared-layer record as a private draft", () => {
      const parsed = parseSharedLayerRecord({
        schema_version: 1,
        name: "my-layer",
        owner_subject: "alice",
        source: "layer my-layer\n",
        updated_at: "2026-12-11T00:00:00.000Z",
      });
      assert.equal(parsed.status, "draft");
      // The v1 bare name is upgraded: namespaced under the owner's own namespace.
      assert.equal(parsed.name, "@alice/my-layer");
      // The upgrade stamps the current contract version; the record reads as private (ADR-0107 draft).
      assert.equal(parsed.schemaVersion, 3);
      assert.equal(parsed.visibility, "private");
    });

    void it("reads a version 2 shared-layer record (the pre-visibility shape) as private", () => {
      const parsed = parseSharedLayerRecord({
        schema_version: 2,
        name: "@alice/my-layer",
        owner_subject: "alice",
        status: "draft",
        source: "layer @alice/my-layer\n",
        updated_at: "2026-12-11T00:00:00.000Z",
      });
      assert.equal(parsed.status, "draft");
      // A v2 record carries no visibility field; private is the only
      // visibility it could have been read in (ADR-0107 draft).
      assert.equal(parsed.visibility, "private");
      assert.equal(parsed.schemaVersion, 3);
    });

    void it("reads a version 3 shared-layer record's visibility and refuses a foreign one", () => {
      const parsed = parseSharedLayerRecord({
        schema_version: 3,
        name: "@alice/my-layer",
        owner_subject: "alice",
        status: "draft",
        visibility: "public",
        source: "layer @alice/my-layer\n",
        updated_at: "2026-12-11T00:00:00.000Z",
      });
      assert.equal(parsed.visibility, "public");
      assert.throws(
        () =>
          parseSharedLayerRecord({
            schema_version: 3,
            name: "@alice/my-layer",
            owner_subject: "alice",
            status: "draft",
            visibility: "friends-only",
            source: "layer @alice/my-layer\n",
            updated_at: "2026-12-11T00:00:00.000Z",
          }),
        InvalidSharedLayerRecordError,
      );
    });

    void it("reads a version 1 session record with bare addition names", () => {
      const parsed = parseEditorSessionRecord({
        schema_version: 1,
        subject: "alice",
        version: 0,
        additions: [{ name: "draft-one", source: "layer draft-one\n" }],
        updated_at: "2026-12-11T00:00:00.000Z",
      });
      // The v1 bare addition name is upgraded: namespaced under the session owner's namespace.
      assert.deepEqual(parsed.additions.map((addition) => addition.name), ["@alice/draft-one"]);
    });

    void it("still rejects an unknown schema version loudly on both contracts", () => {
      assert.throws(
        () =>
          parseSharedLayerRecord({
            schema_version: 4,
            name: "@alice/my-layer",
            owner_subject: "alice",
            status: "draft",
            visibility: "private",
            source: "layer @alice/my-layer\n",
            updated_at: "2026-12-11T00:00:00.000Z",
          }),
        InvalidSharedLayerRecordError,
      );
      assert.throws(
        () =>
          parseEditorSessionRecord({
            schema_version: 3,
            subject: "alice",
            version: 0,
            additions: [],
            updated_at: "2026-12-11T00:00:00.000Z",
          }),
        InvalidEditorSessionRecordError,
      );
    });
  });
});

// ---- the assembly verdicts' wire shape (issue 34) ---------------------

void describe("the staging verdicts' wire shape (issue 34)", () => {
  void it("maps the assembly verdicts to their snake_case wire fields", () => {
    assert.deepEqual(
      stagingVerdictsToJson([
        { code: "version-conflict", formalism: asFormalismName("@x/f"), majors: [1, 2], paths: [["c", "a", "@x/f@1"], ["c", "b", "@x/f@2"]] },
        { code: "major-cycle", path: ["a", "b@2", "a"] },
        { code: "drift", assembly: asLayerName("host"), dependency: asFormalismName("dep"), previousFingerprint: "fp-a", currentFingerprint: "fp-b" },
      ]),
      [
        { code: "version-conflict", formalism: "@x/f", majors: [1, 2], paths: [["c", "a", "@x/f@1"], ["c", "b", "@x/f@2"]] },
        { code: "major-cycle", path: ["a", "b@2", "a"] },
        { code: "drift", assembly: "host", dependency: "dep", previous_fingerprint: "fp-a", current_fingerprint: "fp-b" },
      ],
    );
  });

  void it("keeps the established wire shapes of the earlier verdicts", () => {
    assert.deepEqual(
      stagingVerdictsToJson([
        { code: "built-in-occupied", layer: asLayerName("petri") },
        { code: "namespace-refused", layer: asLayerName("bare-claim"), owner: asOwnerNamespace("alice") },
      ]),
      [
        { code: "built-in-occupied", layer: "petri" },
        { code: "namespace-refused", layer: "bare-claim", owner: "alice" },
      ],
    );
  });
});
