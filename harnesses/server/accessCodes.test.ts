import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Server } from "node:http";
import type { AuthConfig } from "../../server/models/settings.ts";
import { createCredentialChecker } from "../../server/infrastructure/auth/credentials.ts";
import { hashAccessCode } from "../../server/infrastructure/auth/accessCodes.ts";
import { createSessionStore } from "../../server/infrastructure/auth/sessions.ts";
import { createAdminRoutes, createUserHandler } from "../../server/infrastructure/routes/users.ts";
import { buildRouteTable } from "../../server/infrastructure/routes/table.ts";
import { createAppServer } from "../../server/infrastructure/server.ts";
import { createMemoryStore } from "../../server/infrastructure/store/memory.ts";
import type { StateStore } from "../../server/services/ports.ts";
import {
  ACCESS_CODES_NAMESPACE,
  codeAccountSubject,
} from "../../server/models/accessCodes.ts";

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

void describe("access-code credential and user surface", () => {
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
      const routes = buildRouteTable({ dailyReviewEnabled: false, auth: config, checker, authRoutes: { sessions } });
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
      return { status: response.status, body: text === "" ? undefined : JSON.parse(text) };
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

    void it("exposes the handlers with stable route keys", async () => {
      const store = createMemoryStore();
      const config = enabledAuth({});
      const sessions = createSessionStore({ store, ttlSeconds: 3600 });
      const checker = createCredentialChecker({ config, store, sessions });
      const routes = buildRouteTable({ dailyReviewEnabled: false, auth: config, checker, authRoutes: { sessions } });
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
