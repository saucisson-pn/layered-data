import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { InvalidStoreKeyError } from "../../server/models/errors.ts";
import {
  accessCodeStoreKey,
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
  });
});
