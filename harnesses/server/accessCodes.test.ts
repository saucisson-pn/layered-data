import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { IncomingMessage, ServerResponse } from "node:http";
import { HttpError, InvalidAccessCodeRecordError, InvalidStoreKeyError, AccessCodeTakenError } from "../../server/models/errors.ts";
import type { JsonValue } from "../../server/models/json.ts";
import type { AuthConfig } from "../../server/models/settings.ts";
import { createCredentialChecker, SHARED_CODE_IDENTITY } from "../../server/infrastructure/auth/credentials.ts";
import { hashAccessCode } from "../../server/infrastructure/auth/accessCodes.ts";
import { createSessionStore } from "../../server/infrastructure/auth/sessions.ts";
import { createAuthRoutes } from "../../server/infrastructure/routes/auth.ts";
import { createMemoryStore } from "../../server/infrastructure/store/memory.ts";
import type { StateStore } from "../../server/services/ports.ts";
import { createCodeAccount, effectiveRole, ensureAccount, listAccounts } from "../../server/services/users.ts";
import {
  ACCESS_CODE_SCHEMA_VERSION,
  accessCodeRecordToJson,
  accessCodeStoreKey,
  buildAccessCodeRecord,
  codeAccountSubject,
  parseAccessCodeRecord,
} from "../../server/models/accessCodes.ts";
import { identifierOf } from "../../server/models/store.ts";
import { parseUserRecord, userStoreKey } from "../../server/models/users.ts";

// Anchor tests of the access-code credential and the user surface
// (issue 28, ADR-0105 draft): the record contract and its loud
// rejections, the hash shape, the append-only creation semantics, the
// fourth credential in the checker (personal code, shared fallback,
// truthful 401s), the consent route, the admin gate with the
// ADMIN_SUBJECTS bootstrap override, and the on-demand account
// creation at the profile door. All over a real in-memory StateStore,
// with the route table wired exactly like the composition root.

/** A complete enabled-auth config with the issue 28 overrides unset. */
function enabledAuth(overrides: { readonly sharedAccessCode?: string; readonly adminSubjects?: readonly string[] }): AuthConfig {
  return {
    disabled: false,
    issuer: "https://idp.example",
    clientId: "web-client",
    clientSecret: "web-secret",
    apiClientId: "api-client",
    apiClientSecret: "api-secret",
    allowedAudiences: ["web-client"],
    publicBaseUrl: undefined,
    cookieSecure: false,
    sessionTtlSeconds: 3600,
    sharedAccessCode: overrides.sharedAccessCode,
    adminSubjects: overrides.adminSubjects,
  };
}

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

  void describe("the credential checker", () => {
    /** Builds an enabled checker over a fresh store, without any IdP client. */
    function buildChecker(overrides: { readonly sharedAccessCode?: string; readonly adminSubjects?: readonly string[] }): {
      readonly store: StateStore;
      readonly check: (headers: Record<string, string>) => Promise<{ readonly subject: string; readonly via: string }>;
    } {
      const store = createMemoryStore();
      const config = enabledAuth(overrides);
      const checker = createCredentialChecker({ config, store, sessions: createSessionStore({ store, ttlSeconds: 3600 }) });
      return {
        store,
        check: async (headers) => {
          const request = { headers } as unknown as IncomingMessage;
          const auth = await checker.check(request);
          return { subject: auth.identity.subject, via: auth.identity.via };
        },
      };
    }

    void it("resolves a personal code to its account subject", async () => {
      const { store, check } = buildChecker({});
      const hash = hashAccessCode({ code: "atelier-secret-2" });
      const subject = codeAccountSubject(hash);
      await store.set({
        key: accessCodeStoreKey(hash),
        value: accessCodeRecordToJson(buildAccessCodeRecord({ subject, issuedAt: "2026-12-11T10:00:00.000Z" })),
      });
      const identity = await check({ "x-access-code": " atelier-secret-2 " });
      assert.equal(identity.subject, subject);
      assert.equal(identity.via, "access-code");
    });

    void it("keeps the shared-code fallback on the shared identity", async () => {
      const { check } = buildChecker({ sharedAccessCode: "shared-atelier" });
      const identity = await check({ "x-access-code": "shared-atelier" });
      assert.equal(identity.subject, SHARED_CODE_IDENTITY.subject);
      assert.equal(identity.via, "access-code");
    });

    void it("answers a truthful 401 for an unknown code and for no credential", async () => {
      const { check } = buildChecker({});
      await assert.rejects(
        async () => check({ "x-access-code": "not-a-known-code" }),
        (error: unknown) => error instanceof HttpError && error.status === 401 && error.code === "unauthorized" && error.message.includes("unknown"),
      );
      await assert.rejects(
        async () => check({}),
        (error: unknown) =>
          error instanceof HttpError && error.status === 401 && error.message.includes("x-access-code"),
      );
      // An empty header value counts as no credential, not as an unknown code.
      await assert.rejects(
        async () => check({ "x-access-code": "   " }),
        (error: unknown) => error instanceof HttpError && error.status === 401 && error.message.includes("no acceptable credential"),
      );
    });

    void it("still refuses a Bearer credential without the IdP clients", async () => {
      const { check } = buildChecker({});
      await assert.rejects(
        async () => check({ authorization: "Bearer abc.def.ghi" }),
        (error: unknown) => error instanceof Error && error.message.includes("IdP clients"),
      );
    });
  });

  void describe("the profile door creates accounts on demand", () => {
    /** Captures a sendJson response. */
    function captureResponse(): { readonly response: ServerResponse; readonly captured: () => { readonly status: number; readonly body: unknown } } {
      let status = 0;
      let body: unknown;
      const response = {
        writeHead(code: number) {
          status = code;
        },
        end(payload?: string) {
          body = payload === undefined ? undefined : JSON.parse(payload);
        },
      } as unknown as ServerResponse;
      return { response, captured: () => ({ status, body }) };
    }

    void it("creates the account on first contact and never overwrites it", async () => {
      const store = createMemoryStore();
      const routes = createAuthRoutes({
        config: enabledAuth({}),
        sessions: createSessionStore({ store, ttlSeconds: 3600 }),
      });
      const first = captureResponse();
      await routes.me({
        request: {} as unknown as IncomingMessage,
        response: first.response,
        context: { store },
        auth: { identity: { subject: "zitadel|alice", name: "Alice", email: "alice@example.fr", via: "jwt" } },
      });
      const firstPayload = first.captured();
      assert.equal(firstPayload.status, 200);
      const firstBody = firstPayload.body as { subject: string; name: string; role: string; via: string };
      assert.equal(firstBody.subject, "zitadel|alice");
      assert.equal(firstBody.name, "Alice");
      assert.equal(firstBody.role, "user");
      assert.equal(firstBody.via, "jwt");
      // The second contact, with a different name attached, does not
      // overwrite the stored account: append-only, per the decision.
      const second = captureResponse();
      await routes.me({
        request: {} as unknown as IncomingMessage,
        response: second.response,
        context: { store },
        auth: { identity: { subject: "zitadel|alice", name: "Alice Renamed", email: undefined, via: "jwt" } },
      });
      const secondBody = second.captured().body as { name: string };
      assert.equal(secondBody.name, "Alice");
      // A nameless identity falls back to the subject as display name.
      const third = captureResponse();
      await routes.me({
        request: {} as unknown as IncomingMessage,
        response: third.response,
        context: { store },
        auth: { identity: { subject: "nameless-machine", name: undefined, email: undefined, via: "pat" } },
      });
      const thirdBody = third.captured().body as { name: string };
      assert.equal(thirdBody.name, "nameless-machine");
    });
  });

});
