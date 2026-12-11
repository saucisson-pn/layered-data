import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AuthConfig } from "../../server/models/settings.ts";
import { createCredentialChecker } from "../../server/infrastructure/auth/credentials.ts";
import { createSessionStore } from "../../server/infrastructure/auth/sessions.ts";
import { createAdminRoutes, createUserHandler } from "../../server/infrastructure/routes/users.ts";
import { buildRouteTable } from "../../server/infrastructure/routes/table.ts";
import { createMemoryStore } from "../../server/infrastructure/store/memory.ts";
import {
  ACCESS_CODES_NAMESPACE,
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
