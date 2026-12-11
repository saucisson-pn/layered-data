import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AuthConfig } from "../../server/models/settings.ts";
import { createSessionStore } from "../../server/infrastructure/auth/sessions.ts";
import { createAuthRoutes } from "../../server/infrastructure/routes/auth.ts";
import { createMemoryStore } from "../../server/infrastructure/store/memory.ts";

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
