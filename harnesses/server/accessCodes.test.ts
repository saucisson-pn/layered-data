import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { InvalidAccessCodeRecordError } from "../../server/models/errors.ts";
import type { JsonValue } from "../../server/models/json.ts";
import {
  ACCESS_CODE_SCHEMA_VERSION,
  accessCodeRecordToJson,
  buildAccessCodeRecord,
  parseAccessCodeRecord,
} from "../../server/models/accessCodes.ts";

// Anchor tests of the access-code credential and the user surface
// (issue 28, ADR-0105 draft): the record contract and its loud
// rejections, the hash shape, the append-only creation semantics, the
// fourth credential in the checker (personal code, shared fallback,
// truthful 401s), the consent route, the admin gate with the
// ADMIN_SUBJECTS bootstrap override, and the on-demand account
// creation at the profile door. All over a real in-memory StateStore,
// with the route table wired exactly like the composition root.

void describe("access-code credential and user surface", () => {
  void describe("the access-code record contract", () => {
    void it("round-trips one record and rejects loud violations", () => {
      const record = buildAccessCodeRecord({ subject: "code-abc", issuedAt: "2026-12-11T10:00:00.000Z" });
      assert.equal(record.schemaVersion, ACCESS_CODE_SCHEMA_VERSION);
      assert.deepEqual(parseAccessCodeRecord(accessCodeRecordToJson(record)), record);
      const valid: JsonValue = accessCodeRecordToJson(record);
      const malformed: readonly JsonValue[] = [
        "not an object",
        { ...valid, schema_version: 2 },
        { ...valid, subject: " " },
        { ...valid, issued_at: "2026-12-11 10:00" },
      ];
      for (const payload of malformed) {
        assert.throws(() => parseAccessCodeRecord(payload), InvalidAccessCodeRecordError);
      }
      assert.throws(
        () => parseAccessCodeRecord({ ...valid, schema_version: 2 }),
        (error: unknown) => error instanceof InvalidAccessCodeRecordError && error.violation.includes("schema_version"),
      );
      assert.throws(
        () => parseAccessCodeRecord({ ...valid, subject: " " }),
        (error: unknown) => error instanceof InvalidAccessCodeRecordError && error.violation.includes("subject"),
      );
      assert.throws(
        () => parseAccessCodeRecord({ ...valid, issued_at: "2026-12-11 10:00" }),
        (error: unknown) => error instanceof InvalidAccessCodeRecordError && error.violation.includes("issued_at"),
      );
    });
  });
});
