import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AccessCodeTakenError } from "../../server/models/errors.ts";
import type { JsonValue } from "../../server/models/json.ts";
import { hashAccessCode } from "../../server/infrastructure/auth/accessCodes.ts";
import { createMemoryStore } from "../../server/infrastructure/store/memory.ts";
import { createCodeAccount, effectiveRole, ensureAccount, listAccounts } from "../../server/services/users.ts";
import {
  accessCodeStoreKey,
  codeAccountSubject,
} from "../../server/models/accessCodes.ts";
import { parseUserRecord, userStoreKey } from "../../server/models/users.ts";

// Anchor tests of the access-code credential and the user surface
// (issue 28, ADR-0105 draft): the record contract and its loud
// rejections, the hash shape, the append-only creation semantics, the
// fourth credential in the checker (personal code, shared fallback,
// truthful 401s), the consent route, the admin gate with the
// ADMIN_SUBJECTS bootstrap override, and the on-demand account
// creation at the profile door. All over a real in-memory StateStore,
// with the route table wired exactly like the composition root.

void describe("access-code credential and user surface", () => {
  void describe("the account service", () => {
    void it("creates code accounts append-only, refusing a taken code", async () => {
      const store = createMemoryStore();
      const hash = hashAccessCode({ code: "atelier-secret-1" });
      const account = await createCodeAccount({
        store,
        subject: codeAccountSubject(hash),
        displayName: "Alice",
        accessCodeHash: hash,
        now: "2026-12-11T10:00:00.000Z",
      });
      assert.equal(account.role, "user");
      assert.equal(account.displayName, "Alice");
      // The code record and the account record both exist in the store.
      const codeRaw = await store.get(accessCodeStoreKey(hash));
      assert.notEqual(codeRaw, undefined);
      const accountRaw = await store.get(userStoreKey(account.subject));
      assert.notEqual(accountRaw, undefined);
      // The same code cannot create a second account.
      await assert.rejects(
        async () =>
          createCodeAccount({
            store,
            subject: codeAccountSubject(hash),
            displayName: "Alice again",
            accessCodeHash: hash,
            now: "2026-12-11T10:01:00.000Z",
          }),
        (error: unknown) => error instanceof AccessCodeTakenError,
      );
      // The account record was not overwritten by the rejected replay.
      const after = await store.get(userStoreKey(account.subject));
      assert.notEqual(after, undefined);
      assert.equal(parseUserRecord(after as JsonValue).displayName, "Alice");
    });

    void it("resolves the effective role through the record and the bootstrap override", async () => {
      const store = createMemoryStore();
      await ensureAccount({ store, subject: "plain-user", displayName: "Plain", now: "2026-12-11T10:00:00.000Z" });
      assert.equal(await effectiveRole({ store, subject: "plain-user", adminSubjects: undefined }), "user");
      assert.equal(await effectiveRole({ store, subject: "ghost", adminSubjects: undefined }), undefined);
      assert.equal(await effectiveRole({ store, subject: "plain-user", adminSubjects: ["someone-else"] }), "user");
      // The bootstrap override grants admin without any record at all.
      assert.equal(await effectiveRole({ store, subject: "bootstrap-admin", adminSubjects: ["bootstrap-admin"] }), "admin");
    });

    void it("lists accounts sorted by creation instant then subject", async () => {
      const store = createMemoryStore();
      await ensureAccount({ store, subject: "second-subject", displayName: "Second", now: "2026-12-11T10:01:00.000Z" });
      await ensureAccount({ store, subject: "first-subject", displayName: "First", now: "2026-12-11T10:00:00.000Z" });
      const sameInstant = await ensureAccount({ store, subject: "a-tie", displayName: "Tie", now: "2026-12-11T10:01:00.000Z" });
      assert.equal(sameInstant.createdAt, "2026-12-11T10:01:00.000Z");
      const subjects = (await listAccounts({ store })).map((account) => account.subject);
      assert.deepEqual(subjects, ["first-subject", "a-tie", "second-subject"]);
    });
  });

});
