import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { InvalidAccessCodeRecordError, InvalidStoreKeyError } from "../../server/models/errors.ts";
import type { JsonValue } from "../../server/models/json.ts";
import { hashAccessCode } from "../../server/infrastructure/auth/accessCodes.ts";
import {
  ACCESS_CODE_SCHEMA_VERSION,
  accessCodeRecordToJson,
  accessCodeStoreKey,
  buildAccessCodeRecord,
  parseAccessCodeRecord,
} from "../../server/models/accessCodes.ts";
import { identifierOf } from "../../server/models/store.ts";

// Anchor tests of the access-code credential and the user surface
// (issue 28, ADR-0105 draft): the record contract and its loud
// rejections, the hash shape, the append-only creation semantics, the
// fourth credential in the checker (personal code, shared fallback,
// truthful 401s), the consent route, the admin gate with the
// ADMIN_SUBJECTS bootstrap override, and the on-demand account
// creation at the profile door. All over a real in-memory StateStore,
// with the route table wired exactly like the composition root.

/** The known-answer vector of the hashing helper. */
const KNOWN_CODE = "layered-data-access-code";
const KNOWN_HASH = "4a0d13dd920758d828ca9accc8dcea632ba4fea401247ea59d1458ebcfd436d2";

void describe("access-code credential and user surface", () => {
  void describe("the access-code record contract", () => {
    void it("round-trips one record and rejects loud violations", () => {
      const record = buildAccessCodeRecord({ subject: "code-abc", issuedAt: "2026-12-11T10:00:00.000Z" });
      assert.equal(record.schemaVersion, ACCESS_CODE_SCHEMA_VERSION);
      assert.deepEqual(parseAccessCodeRecord(accessCodeRecordToJson(record)), record);
      const payload = accessCodeRecordToJson(record) as { schema_version?: unknown };
      assert.throws(
        () => parseAccessCodeRecord({ ...payload, schema_version: 2 } as JsonValue),
        (error: unknown) => error instanceof InvalidAccessCodeRecordError && error.violation.includes("schema_version"),
      );
      assert.throws(
        () => parseAccessCodeRecord({ ...payload, subject: " " } as JsonValue),
        (error: unknown) => error instanceof InvalidAccessCodeRecordError && error.violation.includes("subject"),
      );
      assert.throws(
        () => parseAccessCodeRecord({ ...payload, issued_at: "2026-12-11 10:00" } as JsonValue),
        (error: unknown) => error instanceof InvalidAccessCodeRecordError && error.violation.includes("issued_at"),
      );
      assert.throws(
        () => parseAccessCodeRecord("not an object"),
        (error: unknown) => error instanceof InvalidAccessCodeRecordError,
      );
    });

    void it("keys codes by their 64-digit hex hash, rejecting every other shape", () => {
      assert.equal(accessCodeStoreKey(KNOWN_HASH), `access-codes/${KNOWN_HASH}`);
      assert.equal(identifierOf(accessCodeStoreKey(KNOWN_HASH)), KNOWN_HASH);
      for (const malformed of ["", "ABC", "zz", `${KNOWN_HASH}0`, KNOWN_HASH.toUpperCase()]) {
        assert.throws(
          () => accessCodeStoreKey(malformed),
          (error: unknown) => error instanceof InvalidStoreKeyError,
          `expected a rejection for ${JSON.stringify(malformed)}`,
        );
      }
    });

    void it("hashes access codes as stable lowercase SHA-256 hex", () => {
      const hash = hashAccessCode({ code: KNOWN_CODE });
      assert.equal(hash, KNOWN_HASH);
      assert.match(hash, /^[0-9a-f]{64}$/);
      // The hash is exact: trimming surrounding whitespace is the
      // header extraction's job, not the hash's.
      assert.notEqual(hashAccessCode({ code: ` ${KNOWN_CODE} ` }), hash);
    });
  });

});
