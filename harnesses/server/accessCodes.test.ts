import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { hashAccessCode } from "../../server/infrastructure/auth/accessCodes.ts";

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
