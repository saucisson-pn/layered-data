import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createMemoryStore } from "../../server/infrastructure/store/memory.ts";
import { InvalidLayerOwnershipError, InvalidStoreKeyError, InvalidUserRecordError } from "../../server/models/errors.ts";
import type { JsonValue } from "../../server/models/json.ts";
import { identifierOf, namespaceOf, storeKey } from "../../server/models/store.ts";
import {
  LAYER_OWNERSHIP_NAMESPACE,
  USERS_NAMESPACE,
  USER_SCHEMA_VERSION,
  buildLayerOwnershipRecord,
  buildUserRecord,
  layerOwnershipStoreKey,
  layerOwnershipToJson,
  parseLayerOwnershipRecord,
  parseUserRecord,
  storeSlug,
  storeSlugSource,
  userRecordToJson,
  userStoreKey,
} from "../../server/models/users.ts";

// Anchor and property tests of the account record contracts (issue 27,
// ADR-0104 draft): the slug encoding that widens store identifiers to
// arbitrary subjects and layer names, the loud rejection of unknown
// schema versions and malformed fields, the store keys of both
// namespaces, and the append-only creation semantics over a real
// StateStore implementation.

// Deterministic pseudo-random generator (LCG), so the properties are reproducible.
const LCG_MULTIPLIER = 1103515245;
const LCG_INCREMENT = 12345;
const LCG_MODULUS = 2147483648;
const PROPERTY_ITERATIONS = 200;

/** Deterministic pseudo-random generator (LCG) seeded with the given value. */
function makeRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * LCG_MULTIPLIER + LCG_INCREMENT) % LCG_MODULUS;
    return state / LCG_MODULUS;
  };
}

/** Generates one arbitrary string from the full printable ASCII range plus a non-ASCII char. */
function randomIdentifier(random: () => number): string {
  const length = 1 + Math.floor(random() * 24);
  let value = "";
  for (let index = 0; index < length; index += 1) {
    value += String.fromCharCode(1 + Math.floor(random() * 126));
  }
  return value;
}

void describe("account record contracts", () => {
  void it("slugs arbitrary identifiers into the store alphabet and back", () => {
    const nasty = [
      "zitadel-user-42",
      "https://idp.linard.fr#alice",
      "Layer_One.2",
      "a-b",
      "a-bc",
      "UPPER",
      "hélène@example",
      "日本語-レイヤー",
      " space lead",
      "\t",
      "-",
      "--",
    ];
    for (const value of nasty) {
      const slug = storeSlug(value);
      assert.match(slug, /^[a-z0-9-]+$/, `slug of ${JSON.stringify(value)}`);
      // The slug is a valid store identifier by construction.
      storeKey(`${USERS_NAMESPACE}/${slug}`);
      assert.equal(storeSlugSource(slug), value, `round trip of ${JSON.stringify(value)}`);
    }
    // Injective on the tricky pairs: a literal hyphen never collides with an escape.
    assert.notEqual(storeSlug("a-b"), storeSlug("a-bc"));
    assert.notEqual(storeSlug("Alice"), storeSlug("alice"));
  });

  void it("rejects malformed slugs at decode time", () => {
    for (const bad of ["abc-", "-xy00", "-00zz", "ABC", "a b", "-0"]) {
      assert.throws(() => storeSlugSource(bad), InvalidStoreKeyError, `decode of ${JSON.stringify(bad)}`);
    }
  });

  void it("property: slug round trip over generated identifiers", () => {
    const random = makeRandom(27);
    const seen = new Set<string>();
    for (let index = 0; index < PROPERTY_ITERATIONS; index += 1) {
      const value = randomIdentifier(random);
      const slug = storeSlug(value);
      assert.match(slug, /^[a-z0-9-]+$/);
      assert.equal(storeSlugSource(slug), value);
      seen.add(slug);
    }
    // Injectivity over the sample: distinct identifiers, distinct slugs.
    assert.equal(seen.size, PROPERTY_ITERATIONS);
  });

  void it("builds, serializes and parses a user record", () => {
    const record = buildUserRecord({
      subject: "zitadel-user-42",
      displayName: "Alban",
      role: "user",
      createdAt: "2026-12-11T10:00:00.000Z",
    });
    assert.deepEqual(record, {
      schemaVersion: USER_SCHEMA_VERSION,
      subject: "zitadel-user-42",
      displayName: "Alban",
      role: "user",
      createdAt: "2026-12-11T10:00:00.000Z",
    });
    const json = userRecordToJson(record);
    assert.deepEqual(json, {
      schema_version: 1,
      subject: "zitadel-user-42",
      display_name: "Alban",
      role: "user",
      created_at: "2026-12-11T10:00:00.000Z",
    });
    assert.deepEqual(parseUserRecord(json), record);
  });

  void it("rejects malformed user records loudly", () => {
    const valid: JsonValue = {
      schema_version: 1,
      subject: "s",
      display_name: "D",
      role: "user",
      created_at: "2026-12-11T10:00:00.000Z",
    };
    const malformed: readonly JsonValue[] = [
      "not an object",
      [valid],
      { ...valid, schema_version: 2 },
      { ...valid, schema_version: "1" },
      { ...valid, subject: "" },
      { ...valid, subject: 42 },
      { ...valid, display_name: "  " },
      { ...valid, role: "root" },
      { ...valid, role: "admin", created_at: "2026-12-11" },
      { ...valid, created_at: "not-a-time" },
      { ...valid, created_at: "2026-13-40T99:00:00.000Z" },
    ];
    for (const payload of malformed) {
      assert.throws(() => parseUserRecord(payload), InvalidUserRecordError);
    }
    // A build with a malformed field is rejected at build time, before any store write.
    assert.throws(
      () => buildUserRecord({ subject: "", displayName: "D", role: "user", createdAt: "2026-12-11T10:00:00.000Z" }),
      InvalidUserRecordError,
    );
  });

  void it("builds, serializes and parses a layer-ownership record", () => {
    const record = buildLayerOwnershipRecord({
      layerName: "petrinet",
      ownerSubject: "zitadel-user-42",
      ownedSince: "2026-12-11T11:00:00.000Z",
    });
    const json = layerOwnershipToJson(record);
    assert.deepEqual(json, {
      schema_version: 1,
      layer_name: "petrinet",
      owner_subject: "zitadel-user-42",
      owned_since: "2026-12-11T11:00:00.000Z",
    });
    assert.deepEqual(parseLayerOwnershipRecord(json), record);
  });

  void it("rejects malformed ownership records, including cross-contract payloads", () => {
    const valid: JsonValue = {
      schema_version: 1,
      layer_name: "petrinet",
      owner_subject: "s",
      owned_since: "2026-12-11T11:00:00.000Z",
    };
    const malformed: readonly JsonValue[] = [
      "not an object",
      { ...valid, schema_version: 2 },
      { ...valid, layer_name: "" },
      { ...valid, owner_subject: "" },
      { ...valid, owned_since: "2026-12-11" },
      // A user record is not an ownership record: it carries no layer_name.
      {
        schema_version: 1,
        subject: "s",
        display_name: "D",
        role: "user",
        created_at: "2026-12-11T10:00:00.000Z",
      },
    ];
    for (const payload of malformed) {
      assert.throws(() => parseLayerOwnershipRecord(payload), InvalidLayerOwnershipError);
    }
    // And an ownership record is not a user record.
    assert.throws(() => parseUserRecord(valid), InvalidUserRecordError);
  });

  void it("keys users by subject slug and ownership by layer-name slug", () => {
    const userKey = userStoreKey("https://idp.linard.fr#alice");
    assert.equal(namespaceOf(userKey), USERS_NAMESPACE);
    assert.equal(storeSlugSource(identifierOf(userKey)), "https://idp.linard.fr#alice");
    const ownershipKey = layerOwnershipStoreKey("Layer_One.2");
    assert.equal(namespaceOf(ownershipKey), LAYER_OWNERSHIP_NAMESPACE);
    assert.equal(storeSlugSource(identifierOf(ownershipKey)), "Layer_One.2");
    assert.notEqual(userStoreKey("Alice"), userStoreKey("alice"));
  });

  void it("round-trips records through the store with append-only creation", async () => {
    const store = createMemoryStore();
    const first = buildUserRecord({
      subject: "zitadel-user-42",
      displayName: "Alban",
      role: "user",
      createdAt: "2026-12-11T10:00:00.000Z",
    });
    const replay = buildUserRecord({
      subject: "zitadel-user-42",
      displayName: "Someone Else",
      role: "admin",
      createdAt: "2026-12-11T12:00:00.000Z",
    });
    const key = userStoreKey("zitadel-user-42");
    // Account creation is append-only: a replayed creation never silently overwrites.
    assert.equal(await store.setIfAbsent({ key, value: userRecordToJson(first) }), true);
    assert.equal(await store.setIfAbsent({ key, value: userRecordToJson(replay) }), false);
    assert.deepEqual(parseUserRecord((await store.get(key)) as JsonValue), first);
    // Ownership lands as a plain keyed write; each namespace lists only its own keys.
    const ownership = buildLayerOwnershipRecord({
      layerName: "petrinet",
      ownerSubject: "zitadel-user-42",
      ownedSince: "2026-12-11T11:00:00.000Z",
    });
    const ownershipKey = layerOwnershipStoreKey("petrinet");
    await store.set({ key: ownershipKey, value: layerOwnershipToJson(ownership) });
    assert.deepEqual(parseLayerOwnershipRecord((await store.get(ownershipKey)) as JsonValue), ownership);
    assert.deepEqual(await store.keys(USERS_NAMESPACE), [key]);
    assert.deepEqual(await store.keys(LAYER_OWNERSHIP_NAMESPACE), [ownershipKey]);
  });
});
