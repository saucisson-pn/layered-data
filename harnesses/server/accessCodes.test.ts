import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { IncomingMessage } from "node:http";
import { HttpError } from "../../server/models/errors.ts";
import type { AuthConfig } from "../../server/models/settings.ts";
import { createCredentialChecker, SHARED_CODE_IDENTITY } from "../../server/infrastructure/auth/credentials.ts";
import { hashAccessCode } from "../../server/infrastructure/auth/accessCodes.ts";
import { createSessionStore } from "../../server/infrastructure/auth/sessions.ts";
import { createMemoryStore } from "../../server/infrastructure/store/memory.ts";
import type { StateStore } from "../../server/services/ports.ts";
import {
  accessCodeRecordToJson,
  accessCodeStoreKey,
  buildAccessCodeRecord,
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

});
