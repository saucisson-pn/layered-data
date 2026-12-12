import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createMemoryStore } from "../../server/infrastructure/store/memory.ts";
import {
  asSemVerString,
  buildFormalismVersionRecord,
  compareSemVer,
  formalismVersionStoreKey,
  formalismVersionToJson,
  nextSemVer,
  parseFormalismVersionRecord,
  parseSemVerString,
} from "../../server/models/formalismVersions.ts";
import type { SemVerString } from "../../server/models/formalismVersions.ts";
import { InvalidFormalismVersionRecordError } from "../../server/models/errors.ts";
import { resolveBareName, resolvePinnedName } from "../../server/services/versioning.ts";
import { userFormalismName } from "../../src/domain/formalismNames.ts";
import { asLayerName } from "../../src/domain/identifiers.ts";

// Anchor tests of the formalism-version contract (issue 32, ADR-0108
// draft): versions are assigned by the workshop, never chosen by the
// author - the first freeze stamps 1.0.0 (the draft replaces semver's
// 0.x.y zone) and every later freeze increments the level the
// classifier assigned. The record is born frozen with the source
// snapshot and the certified dump fingerprint; an unknown
// schema_version is rejected loudly. The bare name resolves to the
// latest frozen version of the latest major over the one StateStore,
// and a draft never resolves - a draft has no version record at all.
// All over a real in-memory StateStore, the same contract the durable
// store implements.

/** The fixed instant of the store writes, so records are comparable. */
const NOW = "2026-12-12T15:00:00.000Z";

/** The formalism names of the tests, composed the one legal way. */
const ALICE_LAYER = userFormalismName({ owner: "alice", layer: "petri" });
const BOB_LAYER = userFormalismName({ owner: "bob", layer: "petri" });

/** Brands one known-good semver the one legal way, at the test's boundary. */
function semver(value: string): SemVerString {
  return asSemVerString({ value });
}

/** Builds one frozen version straight into the store, the freeze's shape without its act. */
async function freezeVersion(options: {
  readonly store: ReturnType<typeof createMemoryStore>;
  readonly name: typeof ALICE_LAYER;
  readonly version: SemVerString;
  readonly fingerprint?: string | null;
}): Promise<void> {
  const record = buildFormalismVersionRecord({
    name: options.name,
    semver: options.version,
    source: `layer ${options.name}\n`,
    frozenAt: NOW,
    dumpFingerprint: options.fingerprint ?? null,
  });
  await options.store.set({ key: formalismVersionStoreKey({ name: options.name, semver: options.version }), value: formalismVersionToJson(record) });
}

void describe("the formalism-version contract (issue 32)", () => {
  void describe("the semver triple", () => {
    void it("parses three dot-separated numeric parts", () => {
      const outcome = parseSemVerString({ semver: "1.2.3" });
      assert.ok(outcome.parsed !== null);
      assert.deepEqual(outcome.parsed, { major: 1, minor: 2, patch: 3 });
    });

    void it("refuses malformed shapes with the violating rule", () => {
      for (const value of ["", "1.2", "1.2.3.4", "1.2.x", "v1.2.3", 42, null]) {
        const outcome = parseSemVerString({ semver: value });
        assert.ok(outcome.parsed === null);
        assert.ok(typeof outcome.violation === "string" && outcome.violation !== "");
      }
    });

    void it("compares major, then minor, then patch - numerically, never lexicographically", () => {
      const first = parseSemVerString({ semver: "1.9.0" });
      const second = parseSemVerString({ semver: "1.10.0" });
      assert.ok(first.parsed !== null && second.parsed !== null);
      assert.ok(compareSemVer({ first: second.parsed, second: first.parsed }) > 0);
      const oldMajor = parseSemVerString({ semver: "1.99.99" });
      const newMajor = parseSemVerString({ semver: "2.0.0" });
      assert.ok(oldMajor.parsed !== null && newMajor.parsed !== null);
      assert.ok(compareSemVer({ first: newMajor.parsed, second: oldMajor.parsed }) > 0);
      const same = parseSemVerString({ semver: "3.1.4" });
      const tie = parseSemVerString({ semver: "3.1.4" });
      assert.ok(same.parsed !== null && tie.parsed !== null);
      assert.equal(compareSemVer({ first: same.parsed, second: tie.parsed }), 0);
    });
  });

  void describe("nextSemVer", () => {
    void it("stamps 1.0.0 for the first freeze - the draft replaces semver's 0.x.y zone", () => {
      assert.equal(nextSemVer({ previous: null, level: "MAJOR" }), "1.0.0");
      assert.equal(nextSemVer({ previous: null, level: "MINOR" }), "1.0.0");
      assert.equal(nextSemVer({ previous: null, level: "PATCH" }), "1.0.0");
    });

    void it("increments the assigned level's component and resets the deeper ones", () => {
      const previous = semver("1.2.3");
      assert.equal(nextSemVer({ previous, level: "PATCH" }), "1.2.4");
      assert.equal(nextSemVer({ previous, level: "MINOR" }), "1.3.0");
      assert.equal(nextSemVer({ previous, level: "MAJOR" }), "2.0.0");
    });
  });

  void describe("the record contract", () => {
    void it("builds and reads back one frozen version roundtrip", () => {
      const record = buildFormalismVersionRecord({
        name: ALICE_LAYER,
        semver: semver("1.0.0"),
        source: "layer @alice/petri\n",
        frozenAt: NOW,
        dumpFingerprint: "sha256:abcd",
      });
      assert.equal(record.schemaVersion, 1);
      assert.equal(record.status, "frozen");
      const readBack = parseFormalismVersionRecord(formalismVersionToJson(record));
      assert.deepEqual(readBack, record);
    });

    void it("accepts a built-in's bare name - the kernel is a set of frozen formalisms (issue 37)", () => {
      const record = buildFormalismVersionRecord({
        name: asLayerName("alpha"),
        semver: semver("1.0.0"),
        source: "layer alpha\n",
        frozenAt: NOW,
        dumpFingerprint: "sha256:abcd",
      });
      assert.equal(record.name, "alpha");
      const readBack = parseFormalismVersionRecord(formalismVersionToJson(record));
      assert.deepEqual(readBack, record);
      // The store key is injective across both name shapes: a bare
      // built-in and a user formalism never collide.
      const bareKey = formalismVersionStoreKey({ name: asLayerName("alpha"), semver: semver("1.0.0") });
      const userKey = formalismVersionStoreKey({ name: ALICE_LAYER, semver: semver("1.0.0") });
      assert.notEqual(bareKey, userKey);
    });

    void it("accepts a null dump fingerprint until the assembly measures it", () => {
      const record = buildFormalismVersionRecord({
        name: ALICE_LAYER,
        semver: semver("1.0.0"),
        source: "layer @alice/petri\n",
        frozenAt: NOW,
        dumpFingerprint: null,
      });
      assert.equal(record.dumpFingerprint, null);
    });

    void it("rejects an unknown schema version loudly", () => {
      const record = formalismVersionToJson(
        buildFormalismVersionRecord({ name: ALICE_LAYER, semver: semver("1.0.0"), source: "layer @alice/petri\n", frozenAt: NOW, dumpFingerprint: null }),
      ) as Record<string, unknown>;
      assert.throws(
        () => parseFormalismVersionRecord({ ...record, schema_version: 2 }),
        InvalidFormalismVersionRecordError,
      );
    });

    void it("refuses every malformed field with the typed contract error", () => {
      const record = formalismVersionToJson(
        buildFormalismVersionRecord({ name: ALICE_LAYER, semver: semver("1.0.0"), source: "layer @alice/petri\n", frozenAt: NOW, dumpFingerprint: null }),
      ) as Record<string, unknown>;
      // A bare name is legal since issue 37; the refused names are
      // those neither rule accepts.
      assert.throws(() => parseFormalismVersionRecord({ ...record, name: "@alice" }), InvalidFormalismVersionRecordError);
      assert.throws(() => parseFormalismVersionRecord({ ...record, name: "1petri" }), InvalidFormalismVersionRecordError);
      assert.throws(() => parseFormalismVersionRecord({ ...record, name: "petri two" }), InvalidFormalismVersionRecordError);
      assert.throws(() => parseFormalismVersionRecord({ ...record, semver: "1.2" }), InvalidFormalismVersionRecordError);
      assert.throws(() => parseFormalismVersionRecord({ ...record, status: "draft" }), InvalidFormalismVersionRecordError);
      assert.throws(() => parseFormalismVersionRecord({ ...record, source: "" }), InvalidFormalismVersionRecordError);
      assert.throws(() => parseFormalismVersionRecord({ ...record, frozen_at: "2026-12-12" }), InvalidFormalismVersionRecordError);
      assert.throws(() => parseFormalismVersionRecord({ ...record, dump_fingerprint: 42 }), InvalidFormalismVersionRecordError);
      assert.throws(() => parseFormalismVersionRecord("not an object"), InvalidFormalismVersionRecordError);
    });

    void it("keys one record per name-and-version, injectively", () => {
      const first = formalismVersionStoreKey({ name: ALICE_LAYER, semver: semver("1.2.3") });
      const second = formalismVersionStoreKey({ name: ALICE_LAYER, semver: semver("1.2.30") });
      const third = formalismVersionStoreKey({ name: BOB_LAYER, semver: semver("1.2.3") });
      assert.notEqual(first, second);
      assert.notEqual(first, third);
      assert.notEqual(second, third);
    });
  });

  void describe("resolveBareName", () => {
    void it("answers nothing for a formalism that was never frozen - a draft never resolves", async () => {
      const store = createMemoryStore();
      assert.equal(await resolveBareName({ store, name: ALICE_LAYER }), null);
    });

    void it("resolves the only frozen version of a formalism", async () => {
      const store = createMemoryStore();
      await freezeVersion({ store, name: ALICE_LAYER, version: semver("1.0.0"), fingerprint: "sha256:abcd" });
      const resolved = await resolveBareName({ store, name: ALICE_LAYER });
      assert.ok(resolved !== null);
      assert.equal(resolved.semver, "1.0.0");
      assert.equal(resolved.dumpFingerprint, "sha256:abcd");
    });

    void it("resolves the latest major over a higher minor of an older major", async () => {
      const store = createMemoryStore();
      await freezeVersion({ store, name: ALICE_LAYER, version: semver("1.99.99") });
      await freezeVersion({ store, name: ALICE_LAYER, version: semver("2.0.0") });
      const resolved = await resolveBareName({ store, name: ALICE_LAYER });
      assert.ok(resolved !== null);
      assert.equal(resolved.semver, "2.0.0");
    });

    void it("resolves the newest version within the major - numerically, never lexicographically", async () => {
      const store = createMemoryStore();
      await freezeVersion({ store, name: ALICE_LAYER, version: semver("2.9.0") });
      await freezeVersion({ store, name: ALICE_LAYER, version: semver("2.10.0") });
      const resolved = await resolveBareName({ store, name: ALICE_LAYER });
      assert.ok(resolved !== null);
      assert.equal(resolved.semver, "2.10.0");
    });

    void it("ignores other formalisms' versions", async () => {
      const store = createMemoryStore();
      await freezeVersion({ store, name: BOB_LAYER, version: semver("3.0.0") });
      await freezeVersion({ store, name: ALICE_LAYER, version: semver("1.0.0") });
      const resolved = await resolveBareName({ store, name: ALICE_LAYER });
      assert.ok(resolved !== null);
      assert.equal(resolved.semver, "1.0.0");
    });

    void it("fails loudly on a corrupt stored record instead of skipping it", async () => {
      const store = createMemoryStore();
      const key = formalismVersionStoreKey({ name: ALICE_LAYER, semver: semver("1.0.0") });
      await store.set({ key, value: { schema_version: 1, name: "petri" } });
      await assert.rejects(() => resolveBareName({ store, name: ALICE_LAYER }), InvalidFormalismVersionRecordError);
    });
  });

  void describe("resolveBareName over the built-in trunk (issue 37)", () => {
    void it("resolves a built-in's stamped version exactly like a user formalism's", async () => {
      const store = createMemoryStore();
      const record = buildFormalismVersionRecord({
        name: asLayerName("alpha"),
        semver: semver("1.0.0"),
        source: "layer alpha\n",
        frozenAt: NOW,
        dumpFingerprint: "sha256:abcd",
      });
      await store.set({ key: formalismVersionStoreKey({ name: asLayerName("alpha"), semver: semver("1.0.0") }), value: formalismVersionToJson(record) });
      const resolved = await resolveBareName({ store, name: asLayerName("alpha") });
      assert.ok(resolved !== null);
      assert.equal(resolved.semver, "1.0.0");
      assert.equal(resolved.dumpFingerprint, "sha256:abcd");
      assert.equal(await resolveBareName({ store, name: asLayerName("beta") }), null);
    });
  });

  void describe("resolvePinnedName (issue 34)", () => {
    void it("answers nothing for a major that was never frozen - the pin refuses the boundary both ways", async () => {
      const store = createMemoryStore();
      await freezeVersion({ store, name: ALICE_LAYER, version: semver("2.0.0") });
      assert.equal(await resolvePinnedName({ store, name: ALICE_LAYER, major: 1 }), null);
      assert.equal(await resolvePinnedName({ store, name: ALICE_LAYER, major: 3 }), null);
    });

    void it("resolves the newest frozen version of the pinned major - the pin refuses the major boundary", async () => {
      const store = createMemoryStore();
      await freezeVersion({ store, name: ALICE_LAYER, version: semver("1.99.99") });
      await freezeVersion({ store, name: ALICE_LAYER, version: semver("2.1.0") });
      await freezeVersion({ store, name: ALICE_LAYER, version: semver("2.10.0"), fingerprint: "sha256:abcd" });
      await freezeVersion({ store, name: ALICE_LAYER, version: semver("3.0.0") });
      const resolved = await resolvePinnedName({ store, name: ALICE_LAYER, major: 2 });
      assert.ok(resolved !== null);
      assert.equal(resolved.semver, "2.10.0");
      assert.equal(resolved.dumpFingerprint, "sha256:abcd");
    });

    void it("resolves numerically within the major, never lexicographically", async () => {
      const store = createMemoryStore();
      await freezeVersion({ store, name: ALICE_LAYER, version: semver("1.9.0") });
      await freezeVersion({ store, name: ALICE_LAYER, version: semver("1.10.0") });
      const resolved = await resolvePinnedName({ store, name: ALICE_LAYER, major: 1 });
      assert.ok(resolved !== null);
      assert.equal(resolved.semver, "1.10.0");
    });

    void it("ignores other formalisms' versions in the pinned major", async () => {
      const store = createMemoryStore();
      await freezeVersion({ store, name: BOB_LAYER, version: semver("2.5.0") });
      await freezeVersion({ store, name: ALICE_LAYER, version: semver("2.1.0") });
      const resolved = await resolvePinnedName({ store, name: ALICE_LAYER, major: 2 });
      assert.ok(resolved !== null);
      assert.equal(resolved.semver, "2.1.0");
    });

    void it("fails loudly on a corrupt stored record instead of skipping it", async () => {
      const store = createMemoryStore();
      const key = formalismVersionStoreKey({ name: ALICE_LAYER, semver: semver("1.0.0") });
      await store.set({ key, value: { schema_version: 1, name: "petri" } });
      await assert.rejects(() => resolvePinnedName({ store, name: ALICE_LAYER, major: 1 }), InvalidFormalismVersionRecordError);
    });
  });
});
