import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createMemoryStore } from "../../server/infrastructure/store/memory.ts";
import { applyGesture, publishLayer } from "../../server/services/writes.ts";
import { layerOwnershipStoreKey } from "../../server/models/users.ts";
import { sharedLayerStoreKey } from "../../server/models/sharedLayers.ts";
import { layerName } from "../../server/models/layers.ts";
import { editorSessionStoreKey } from "../../server/models/editorSessions.ts";

// Anchor tests of the write acts (issue 29): the ownership claim is
// the setIfAbsent atomic (the first writer of a name owns it), a
// refused staging never leaves a claimed-but-empty name behind, the
// act itself refuses the built-in signature (defense in depth,
// original ADR-0103 decision 4), and the session gesture moves the
// version under its optimistic base. All over a real in-memory
// StateStore, the same contract the durable store implements.

/** The fixed instant of the store writes, so records are comparable. */
const NOW = "2026-12-11T15:00:00.000Z";

/** The built-in signature of the tests. */
const READONLY_LAYER_NAMES = ["alpha", "record"].map(layerName);
const NOOP_LOGGER: (level: "DEBUG", event: string, fields: Record<string, unknown>) => void = () => {};

/** A source block that writes exactly one well-formed layer. */
function layerSource(name: string): string {
  return `layer ${name}\n  specification\n    ${name}\n      abstract answer\n`;
}

void describe("the write acts (issue 29)", () => {
  void describe("publishLayer", () => {
    void it("claims an unowned name atomically and writes the layer record", async () => {
      const store = createMemoryStore();
      const outcome = await publishLayer({
        store,
        name: layerName("my-layer"),
        source: layerSource("my-layer"),
        ownerSubject: "alice",
        now: NOW,
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      assert.equal(outcome.outcome, "written");
      // Justification: the outcome check above narrowed the union.
      assert.equal((outcome as { created: boolean }).created, true);
      const ownership = await store.get(layerOwnershipStoreKey("my-layer"));
      assert.ok(ownership !== undefined);
      const record = await store.get(sharedLayerStoreKey(layerName("my-layer")));
      assert.ok(record !== undefined);
    });

    void it("lets the owner replace the layer without a new claim", async () => {
      const store = createMemoryStore();
      const first = await publishLayer({
        store,
        name: layerName("my-layer"),
        source: layerSource("my-layer"),
        ownerSubject: "alice",
        now: NOW,
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      assert.equal(first.outcome, "written");
      const second = await publishLayer({
        store,
        name: layerName("my-layer"),
        source: layerSource("my-layer"),
        ownerSubject: "alice",
        now: "2026-12-11T15:01:00.000Z",
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      assert.equal(second.outcome, "written");
      // Justification: the outcome check above narrowed the union.
      const written = second as { created: boolean; record: { updatedAt: string } };
      assert.equal(written.created, false);
      assert.equal(written.record.updatedAt, "2026-12-11T15:01:00.000Z");
    });

    void it("refuses another account's layer and writes nothing", async () => {
      const store = createMemoryStore();
      await publishLayer({
        store,
        name: layerName("my-layer"),
        source: layerSource("my-layer"),
        ownerSubject: "alice",
        now: NOW,
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      const outcome = await publishLayer({
        store,
        name: layerName("my-layer"),
        source: layerSource("my-layer"),
        ownerSubject: "bob",
        now: NOW,
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      assert.equal(outcome.outcome, "owned-by-another");
      // Justification: the outcome check above narrowed the union.
      assert.equal((outcome as { ownerSubject: string }).ownerSubject, "alice");
      const ownership = await store.get(layerOwnershipStoreKey("my-layer"));
      assert.ok(ownership !== undefined);
    });

    void it("refuses the built-in signature itself, whatever the caller judged (defense in depth)", async () => {
      const store = createMemoryStore();
      const outcome = await publishLayer({
        store,
        name: layerName("alpha"),
        source: layerSource("alpha"),
        ownerSubject: "alice",
        now: NOW,
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      assert.equal(outcome.outcome, "refused");
      // Justification: the outcome check above narrowed the union.
      const verdicts = (outcome as { verdicts: readonly { code: string; layer?: string }[] }).verdicts;
      assert.deepEqual(verdicts.map((verdict) => verdict.code), ["built-in-occupied"]);
      // The act never wrote: no claim, no record.
      assert.equal(await store.get(layerOwnershipStoreKey("alpha")), undefined);
      assert.equal(await store.get(sharedLayerStoreKey(layerName("alpha"))), undefined);
    });

    void it("never leaves a claimed-but-empty name behind a refused staging", async () => {
      const store = createMemoryStore();
      const outcome = await publishLayer({
        store,
        name: layerName("my-layer"),
        source: "layer\n",
        ownerSubject: "alice",
        now: NOW,
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      assert.equal(outcome.outcome, "refused");
      assert.equal(await store.get(layerOwnershipStoreKey("my-layer")), undefined);
      assert.equal(await store.get(sharedLayerStoreKey(layerName("my-layer"))), undefined);
    });
  });

  void describe("applyGesture", () => {
    void it("starts a fresh session at version 0 and applies the first gesture", async () => {
      const store = createMemoryStore();
      const outcome = await applyGesture({
        store,
        subject: "alice",
        name: layerName("draft-one"),
        source: layerSource("draft-one"),
        baseVersion: 0,
        now: NOW,
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      assert.equal(outcome.outcome, "applied");
      // Justification: the outcome check above narrowed the union.
      const record = (outcome as { record: { version: number; additions: readonly { name: string }[] } }).record;
      assert.equal(record.version, 1);
      assert.deepEqual(record.additions.map((addition) => addition.name), ["draft-one"]);
      const stored = await store.get(editorSessionStoreKey("alice"));
      assert.ok(stored !== undefined);
    });

    void it("replaces the same-name addition and keeps the others", async () => {
      const store = createMemoryStore();
      await applyGesture({
        store,
        subject: "alice",
        name: layerName("draft-one"),
        source: layerSource("draft-one"),
        baseVersion: 0,
        now: NOW,
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      await applyGesture({
        store,
        subject: "alice",
        name: layerName("draft-two"),
        source: layerSource("draft-two"),
        baseVersion: 1,
        now: NOW,
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      const outcome = await applyGesture({
        store,
        subject: "alice",
        name: layerName("draft-one"),
        source: layerSource("draft-one"),
        baseVersion: 2,
        now: NOW,
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      assert.equal(outcome.outcome, "applied");
      // Justification: the outcome check above narrowed the union.
      const record = (outcome as { record: { version: number; additions: readonly { name: string }[] } }).record;
      assert.equal(record.version, 3);
      assert.deepEqual(record.additions.map((addition) => addition.name), ["draft-two", "draft-one"]);
    });

    void it("answers a stale base with a conflict carrying the current snapshot", async () => {
      const store = createMemoryStore();
      await applyGesture({
        store,
        subject: "alice",
        name: layerName("draft-one"),
        source: layerSource("draft-one"),
        baseVersion: 0,
        now: NOW,
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      const outcome = await applyGesture({
        store,
        subject: "alice",
        name: layerName("draft-two"),
        source: layerSource("draft-two"),
        baseVersion: 0,
        now: NOW,
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      assert.equal(outcome.outcome, "conflict");
      // Justification: the outcome check above narrowed the union.
      const record = (outcome as { record: { version: number } }).record;
      assert.equal(record.version, 1);
      // The session record did not move.
      const outcomeAgain = await applyGesture({
        store,
        subject: "alice",
        name: layerName("draft-two"),
        source: layerSource("draft-two"),
        baseVersion: 0,
        now: NOW,
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      assert.equal(outcomeAgain.outcome, "conflict");
    });

    void it("refuses a gesture aimed at a built-in layer (defense in depth)", async () => {
      const store = createMemoryStore();
      const outcome = await applyGesture({
        store,
        subject: "alice",
        name: layerName("record"),
        source: layerSource("record"),
        baseVersion: 0,
        now: NOW,
        readonlyLayerNames: READONLY_LAYER_NAMES,
        logger: NOOP_LOGGER,
      });
      assert.equal(outcome.outcome, "refused");
      // Justification: the outcome check above narrowed the union.
      const verdicts = (outcome as { verdicts: readonly { code: string }[] }).verdicts;
      assert.deepEqual(verdicts.map((verdict) => verdict.code), ["built-in-edited"]);
      assert.equal(await store.get(editorSessionStoreKey("alice")), undefined);
    });
  });
});
