import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { IncomingMessage, ServerResponse } from "node:http";
import { HttpError } from "../../../server/models/errors.ts";
import { MAX_PENDING_LOGINS, createAuthRoutes } from "../../../server/infrastructure/routes/auth.ts";
import { createSessionStore } from "../../../server/infrastructure/auth/sessions.ts";
import { createMemoryStore } from "../../../server/infrastructure/store/memory.ts";
import type { AuthConfig } from "../../../server/models/settings.ts";
import type { OidcClient } from "../../../server/infrastructure/auth/oidc.ts";
import type { JwksClient } from "../../../server/infrastructure/auth/jwks.ts";

// Anchor tests of the /auth/* route handlers (issue 18): the login
// redirect carries PKCE/state/nonce, the pending-login map is bounded
// (FIFO eviction on the unauthenticated /auth/login), and a disabled
// auth answers 400 instead of redirecting.

const CONFIG: AuthConfig = {
  disabled: false,
  issuer: "https://idp.example",
  clientId: "web-client",
  clientSecret: "web-secret",
  apiClientId: "api-client",
  apiClientSecret: "api-secret",
  allowedAudiences: ["web-client"],
  publicBaseUrl: "https://app.example",
  cookieSecure: false,
  sessionTtlSeconds: 3600,
  sharedAccessCode: undefined,
  adminSubjects: undefined,
};

function fakeJwks(): JwksClient {
  return {
    metadata: () => Promise.resolve({
      issuer: "https://idp.example",
      authorizationEndpoint: "https://idp.example/authorize",
      tokenEndpoint: "https://idp.example/token",
      introspectionEndpoint: "https://idp.example/introspect",
      userinfoEndpoint: "https://idp.example/userinfo",
      endSessionEndpoint: "https://idp.example/logout",
      jwksUri: "https://idp.example/keys",
    }),
    getKey: () => Promise.reject(new Error("no keys in this harness")),
  };
}

function fakeOidc(): OidcClient {
  return {
    authorizeUrl: ({ state, nonce, pkceChallenge }) =>
      Promise.resolve(`https://idp.example/authorize?state=${state}&nonce=${nonce}&code_challenge=${pkceChallenge}`),
    exchangeCode: () => Promise.resolve({ accessToken: "a", idToken: "i", refreshToken: undefined }),
    introspect: () => Promise.resolve({ active: false, subject: undefined }),
    endSessionUrl: () => Promise.resolve("https://idp.example/logout"),
  };
}

interface Captured {
  readonly status: number;
  readonly location: string | undefined;
}

function mockCall(url: string): { readonly request: IncomingMessage; readonly response: ServerResponse; readonly captured: () => Captured } {
  let captured: Captured = { status: 0, location: undefined };
  const request = { url, headers: { host: "app.example" } } as unknown as IncomingMessage;
  void request;
  const response = {
    writeHead(status: number, headers: Record<string, string>) {
      captured = { status, location: headers.location };
    },
    end() {},
  } as unknown as ServerResponse;
  return { request, response, captured: () => captured };
}

void describe("/auth/* route handlers", () => {
  void it("login redirects with state, nonce and a PKCE challenge", async () => {
    const routes = createAuthRoutes({ config: CONFIG, oidc: fakeOidc(), sessions: createSessionStore({ store: createMemoryStore(), ttlSeconds: 3600 }) });
    const call = mockCall("/auth/login");
    await routes.login({ request: call.request, response: call.response, context: { store: createMemoryStore() } });
    const { status, location } = call.captured();
    assert.equal(status, 302);
    const url = new URL(location as string);
    assert.ok(url.searchParams.get("state") !== null);
    assert.ok(url.searchParams.get("nonce") !== null);
    assert.ok(url.searchParams.get("code_challenge") !== null);
  });

  void it("bounds the pending-login map with FIFO eviction", async () => {
    const routes = createAuthRoutes({ config: CONFIG, oidc: fakeOidc(), jwks: fakeJwks(), sessions: createSessionStore({ store: createMemoryStore(), ttlSeconds: 3600 }) });
    const states: string[] = [];
    for (let index = 0; index <= MAX_PENDING_LOGINS; index += 1) {
      const call = mockCall("/auth/login");
      await routes.login({ request: call.request, response: call.response, context: { store: createMemoryStore() } });
      states.push(new URL(call.captured().location as string).searchParams.get("state") as string);
    }
    // The oldest state was evicted: its callback is rejected as unknown.
    const context = { store: createMemoryStore() };
    const evicted = mockCall(`/auth/callback?code=x&state=${states[0]}`);
    await assert.rejects(
      async () => routes.callback({ request: evicted.request, response: evicted.response, context }),
      (error: unknown) => error instanceof HttpError && error.status === 401 && error.message.includes("unknown or expired login state"),
    );
    // The most recent state is still known: it passes the state lookup
    // and fails later, on the missing JWKS in this harness.
    const latest = mockCall(`/auth/callback?code=x&state=${states[states.length - 1]}`);
    await assert.rejects(
      async () => routes.callback({ request: latest.request, response: latest.response, context }),
      (error: unknown) => error instanceof Error && !error.message.includes("unknown or expired login state"),
    );
  });

  void it("answers 400 on login when auth is disabled", async () => {
    const routes = createAuthRoutes({
      config: { ...CONFIG, disabled: true },
      sessions: createSessionStore({ store: createMemoryStore(), ttlSeconds: 3600 }),
    });
    const call = mockCall("/auth/login");
    await assert.rejects(
      async () => routes.login({ request: call.request, response: call.response, context: { store: createMemoryStore() } }),
      (error: unknown) => error instanceof HttpError && error.status === 400,
    );
  });
});
