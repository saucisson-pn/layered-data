import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildModelEditorSessionRecord,
  modelEditorSessionStoreKey,
  modelEditorSessionToJson,
  parseModelEditorSessionRecord,
} from "../../server/models/modelEditorSessions.ts";
import { InvalidModelEditorSessionRecordError } from "../../server/models/errors.ts";
import { createMemoryStore } from "../../server/infrastructure/store/memory.ts";

// Anchor tests of the model-editor-session contract (issue 41,
// original #198, #218 to #221): the resumable canvas as one versioned
// record of the one StateStore. The shape is validated loudly on
// every edge - the claimed model name is namespaced under its owner,
// the element ids are unique, the arcs reference placed ends, the
// coordinates are finite, the version is a non-negative integer -
// and the record roundtrips through the wire JSON.

/** The fixed instant of the store writes, so records are comparable. */
const NOW = "2026-12-12T21:00:00.000Z";

/** A well-formed session payload. */
function validPayload(): Record<string, unknown> {
  return {
    schema_version: 1,
    subject: "alice",
    version: 3,
    model: { name: "my-model", formalism: "petrinet-scheme", display: "petrinet-display" },
    elements: [
      { id: "e1", type: "place_type", x: 10.5, y: 20 },
      { id: "e2", type: "transition_type", x: -30, y: 0 },
    ],
    arcs: [{ id: "a1", type: "arc_type", source: "e1", target: "e2", waypoints: [{ x: 1, y: 2 }] }],
    updated_at: NOW,
  };
}

void describe("the model-editor-session contract (issue 41)", () => {
  void it("builds and reads back one session roundtrip", () => {
    const record = buildModelEditorSessionRecord({
      subject: "alice",
      version: 3,
      model: { name: "my-model", formalism: "petrinet-scheme", display: "petrinet-display" },
      elements: [
        { id: "e1", type: "place_type", x: 10.5, y: 20 },
        { id: "e2", type: "transition_type", x: -30, y: 0 },
      ],
      arcs: [{ id: "a1", type: "arc_type", source: "e1", target: "e2", waypoints: [{ x: 1, y: 2 }] }],
      updatedAt: NOW,
    });
    // The claimed model name is namespaced under its owner (ADR-0106).
    assert.equal(record.model.name, "@alice/my-model");
    const readBack = parseModelEditorSessionRecord(modelEditorSessionToJson(record));
    assert.deepEqual(readBack, record);
  });

  void it("stores and resumes through the one StateStore, keyed by subject", async () => {
    const store = createMemoryStore();
    const record = buildModelEditorSessionRecord({
      subject: "alice",
      version: 1,
      model: { name: "m", formalism: "f", display: "d" },
      elements: [{ id: "e1", type: "t", x: 0, y: 0 }],
      arcs: [],
      updatedAt: NOW,
    });
    await store.set({ key: modelEditorSessionStoreKey({ subject: "alice" }), value: modelEditorSessionToJson(record) });
    const raw = await store.get(modelEditorSessionStoreKey({ subject: "alice" }));
    assert.ok(raw !== undefined);
    assert.deepEqual(parseModelEditorSessionRecord(raw), record);
    assert.notEqual(modelEditorSessionStoreKey({ subject: "bob" }).toString(), modelEditorSessionStoreKey({ subject: "alice" }).toString());
  });

  void it("rejects every violated field with the typed contract error", () => {
    const base = validPayload();
    assert.throws(() => parseModelEditorSessionRecord({ ...base, schema_version: 2 } as never), InvalidModelEditorSessionRecordError);
    assert.throws(() => parseModelEditorSessionRecord({ ...base, subject: "" } as never), InvalidModelEditorSessionRecordError);
    assert.throws(() => parseModelEditorSessionRecord({ ...base, version: -1 } as never), InvalidModelEditorSessionRecordError);
    assert.throws(() => parseModelEditorSessionRecord({ ...base, version: 1.5 } as never), InvalidModelEditorSessionRecordError);
    // Duplicate element ids.
    assert.throws(
      () =>
        parseModelEditorSessionRecord({
          ...base,
          elements: [
            { id: "e1", type: "t", x: 0, y: 0 },
            { id: "e1", type: "t", x: 1, y: 1 },
          ],
        } as never),
      InvalidModelEditorSessionRecordError,
    );
    // An arc referencing an unplaced end.
    assert.throws(() => parseModelEditorSessionRecord({ ...base, arcs: [{ id: "a1", type: "t", source: "e1", target: "e9", waypoints: [] }] } as never), InvalidModelEditorSessionRecordError);
    // A non-finite coordinate.
    assert.throws(() => parseModelEditorSessionRecord({ ...base, elements: [{ id: "e1", type: "t", x: Number.POSITIVE_INFINITY, y: 0 }] } as never), InvalidModelEditorSessionRecordError);
    // A malformed timestamp.
    assert.throws(() => parseModelEditorSessionRecord({ ...base, updated_at: "2026-12-12" } as never), InvalidModelEditorSessionRecordError);
    assert.throws(() => parseModelEditorSessionRecord("not an object" as never), InvalidModelEditorSessionRecordError);
  });
});
