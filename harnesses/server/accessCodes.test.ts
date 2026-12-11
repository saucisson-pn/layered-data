import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Server } from "node:http";
import { HttpError, InvalidAccessCodeRecordError, InvalidStoreKeyError, AccessCodeTakenError } from "../../server/models/errors.ts";
import type { JsonValue } from "../../server/models/json.ts";
import type { AuthConfig } from "../../server/models/settings.ts";
import { createRateLimiter } from "../../server/services/rateLimit.ts";
import { createCredentialChecker, SHARED_CODE_IDENTITY } from "../../server/infrastructure/auth/credentials.ts";
import { hashAccessCode } from "../../server/infrastructure/auth/accessCodes.ts";
import { createSessionStore } from "../../server/infrastructure/auth/sessions.ts";
import { createAuthRoutes } from "../../server/infrastructure/routes/auth.ts";
import { createAdminRoutes, createUserHandler } from "../../server/infrastructure/routes/users.ts";
import { buildRouteTable } from "../../server/infrastructure/routes/table.ts";
import { createAppServer } from "../../server/infrastructure/server.ts";
import { createMemoryStore } from "../../server/infrastructure/store/memory.ts";
import type { StateStore } from "../../server/services/ports.ts";
import { createCodeAccount, effectiveRole, ensureAccount, listAccounts } from "../../server/services/users.ts";
import {
  ACCESS_CODES_NAMESPACE,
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
      const valid: JsonValue = {
        schema_version: 1,
        subject: "code-abc",
        issued_at: "2026-12-11T10:00:00.000Z",
      };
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

  void describe("the consent and admin routes over HTTP", () => {
    /** Runs the whole user surface over a real loopback server. */
    async function withSurface(overrides: { readonly sharedAccessCode?: string; readonly adminSubjects?: readonly string[] }): Promise<{
      readonly server: Server;
      readonly port: number;
      readonly store: StateStore;
    }> {
      const store = createMemoryStore();
      const config = enabledAuth(overrides);
      const sessions = createSessionStore({ store, ttlSeconds: 3600 });
      const checker = createCredentialChecker({ config, store, sessions });
      const routes = buildRouteTable({ dailyReviewEnabled: false, auth: config, checker, authRoutes: { sessions }, rateLimiter: createRateLimiter({ store, limit: 120, windowSeconds: 60 }) });
      const server = createAppServer({ routes, context: { store }, staticRoot: "/nonexistent" });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const port = (server.address() as { port: number }).port;
      return { server, port, store };
    }

    /** One JSON call against the surface. */
    async function call(
      port: number,
      method: string,
      path: string,
      body: string | undefined,
      headers: Record<string, string>,
    ): Promise<{ readonly status: number; readonly body: unknown }> {
      // exactOptionalPropertyTypes: fetch's optional body property
      // does not admit an explicit undefined, so the body key is set
      // only when a body exists.
      const init = body === undefined
        ? { method, headers }
        : { method, headers: { ...headers, "content-type": "application/json" }, body };
      const response = await fetch(`http://127.0.0.1:${port}${path}`, init);
      const text = await response.text();
      // The response body is parsed into an explicitly unknown variable,
      // the http.ts readJsonBody pattern, so no any-typed value flows
      // through the harness.
      let parsed: unknown;
      if (text !== "") {
        parsed = JSON.parse(text);
      }
      return { status: response.status, body: parsed };
    }

    void it("serves the consent route and the fourth credential end to end", async () => {
      const aliceCode = "atelier-alice-1";
      const aliceHash = hashAccessCode({ code: aliceCode });
      const aliceSubject = codeAccountSubject(aliceHash);
      const adminCode = "atelier-admin-1";
      const adminSubject = codeAccountSubject(hashAccessCode({ code: adminCode }));
      const surface = await withSurface({ adminSubjects: [adminSubject] });
      try {
        // The consent route is public and answers 201 with the record.
        const created = await call(surface.port, "POST", "/api/users", JSON.stringify({ display_name: "Alice", access_code: aliceCode }), {});
        assert.equal(created.status, 201);
        const createdBody = created.body as { subject: string; display_name: string; role: string; schema_version: number };
        assert.equal(createdBody.subject, aliceSubject);
        assert.equal(createdBody.display_name, "Alice");
        assert.equal(createdBody.role, "user");
        assert.equal(createdBody.schema_version, 1);
        // The same code is taken: 409 access-code-taken.
        const replay = await call(surface.port, "POST", "/api/users", JSON.stringify({ display_name: "Alice", access_code: aliceCode }), {});
        assert.equal(replay.status, 409);
        assert.equal((replay.body as { error: { code: string } }).error.code, "access-code-taken");
        // A too-short code is a 400, not a creation.
        const short = await call(surface.port, "POST", "/api/users", JSON.stringify({ display_name: "Bob", access_code: "short" }), {});
        assert.equal(short.status, 400);
        assert.equal((short.body as { error: { code: string } }).error.code, "invalid-account");
        // The x-access-code credential resolves to the account at the
        // profile door, which reports the stored display name.
        const me = await call(surface.port, "GET", "/auth/me", undefined, { "x-access-code": aliceCode });
        assert.equal(me.status, 200);
        const meBody = me.body as { subject: string; name: string; via: string; role: string };
        assert.equal(meBody.subject, aliceSubject);
        assert.equal(meBody.name, "Alice");
        assert.equal(meBody.via, "access-code");
        assert.equal(meBody.role, "user");
        // An unknown code is the truthful 401.
        const unknown = await call(surface.port, "GET", "/auth/me", undefined, { "x-access-code": "not-a-known-code" });
        assert.equal(unknown.status, 401);
        // A non-admin account gets the truthful 403 on the admin surface.
        const forbidden = await call(surface.port, "GET", "/api/admin/users", undefined, { "x-access-code": aliceCode });
        assert.equal(forbidden.status, 403);
        assert.equal((forbidden.body as { error: { code: string } }).error.code, "forbidden");
        // The ADMIN_SUBJECTS bootstrap override opens the surface.
        const adminCreation = await call(surface.port, "POST", "/api/users", JSON.stringify({ display_name: "The Admin", access_code: adminCode }), {});
        assert.equal(adminCreation.status, 201);
        const listed = await call(surface.port, "GET", "/api/admin/users", undefined, { "x-access-code": adminCode });
        assert.equal(listed.status, 200);
        const users = (listed.body as { users: { subject: string }[] }).users.map((user) => user.subject);
        assert.deepEqual([...users].sort(), [aliceSubject, adminSubject].sort());
        // Revocation removes the record and the code with it.
        const revoked = await call(
          surface.port,
          "POST",
          "/api/admin/users/revoke",
          JSON.stringify({ subject: aliceSubject }),
          { "x-access-code": adminCode },
        );
        assert.equal(revoked.status, 200);
        const revokedBody = revoked.body as { revoked: boolean; subject: string; access_codes_revoked: number };
        assert.equal(revokedBody.revoked, true);
        assert.equal(revokedBody.subject, aliceSubject);
        assert.equal(revokedBody.access_codes_revoked, 1);
        const revokedMe = await call(surface.port, "GET", "/auth/me", undefined, { "x-access-code": aliceCode });
        assert.equal(revokedMe.status, 401);
        // An unknown subject is the truthful 404.
        const missing = await call(
          surface.port,
          "POST",
          "/api/admin/users/revoke",
          JSON.stringify({ subject: "ghost" }),
          { "x-access-code": adminCode },
        );
        assert.equal(missing.status, 404);
        // The shared-code fallback resolves to the shared identity.
        const sharedSurface = await withSurface({ sharedAccessCode: "shared-atelier" });
        try {
          const sharedMe = await call(sharedSurface.port, "GET", "/auth/me", undefined, { "x-access-code": "shared-atelier" });
          assert.equal(sharedMe.status, 200);
          const sharedBody = sharedMe.body as { subject: string; via: string };
          assert.equal(sharedBody.subject, "shared-code");
          assert.equal(sharedBody.via, "access-code");
        } finally {
          sharedSurface.server.close();
        }
      } finally {
        surface.server.close();
      }
    });

    void it("exposes the handlers with stable route keys", () => {
      const store = createMemoryStore();
      const config = enabledAuth({});
      const sessions = createSessionStore({ store, ttlSeconds: 3600 });
      const checker = createCredentialChecker({ config, store, sessions });
      const routes = buildRouteTable({ dailyReviewEnabled: false, auth: config, checker, authRoutes: { sessions }, rateLimiter: createRateLimiter({ store, limit: 120, windowSeconds: 60 }) });
      assert.ok(routes.has("POST /api/users"));
      assert.ok(routes.has("GET /api/admin/users"));
      assert.ok(routes.has("POST /api/admin/users/revoke"));
      assert.equal(routes.get("POST /api/users"), createUserHandler);
      const admin = createAdminRoutes({ config });
      assert.notEqual(admin.listUsers, undefined);
      assert.notEqual(admin.revokeUser, undefined);
      // The access-codes namespace is exercised only through the store
      // contract, never by a second persistence surface.
      assert.equal(ACCESS_CODES_NAMESPACE, "access-codes");
    });
  });
});
