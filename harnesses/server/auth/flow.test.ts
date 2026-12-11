import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { request } from "node:http";
import type { IncomingMessage } from "node:http";
import type { Server } from "node:http";
import { createAppServer } from "../../../server/infrastructure/server.ts";
import { buildRouteTable } from "../../../server/infrastructure/routes/table.ts";
import { createJwksClient } from "../../../server/infrastructure/auth/jwks.ts";
import { createOidcClient } from "../../../server/infrastructure/auth/oidc.ts";
import { createSessionStore } from "../../../server/infrastructure/auth/sessions.ts";
import { createCredentialChecker } from "../../../server/infrastructure/auth/credentials.ts";
import { createMemoryStore } from "../../../server/infrastructure/store/memory.ts";
import { createRateLimiter } from "../../../server/services/rateLimit.ts";
import { setLogSink } from "../../../server/infrastructure/logger.ts";
import type { LogCall } from "../../../server/infrastructure/logger.ts";
import type { AuthConfig } from "../../../server/models/settings.ts";
import { startFakeIdp } from "../fakeIdp.ts";

// The end-to-end auth flow harness (issue 18/19): a real app server
// wired exactly like the composition root, against the in-process fake
// IdP - /auth/login redirects with PKCE, the callback exchanges the
// code, verifies the id_token and sets the sid cookie, /auth/me reads
// the session, a protected /api route accepts the cookie and rejects
// anonymous, /auth/logout destroys the session.

interface ProbeResult {
  readonly status: number;
  readonly headers: IncomingMessage["headers"];
  readonly body: string;
}

function probe(options: { readonly port: number; readonly path: string; readonly headers?: Record<string, string> }): Promise<ProbeResult> {
  const { port, path, headers } = options;
  return new Promise((resolve, reject) => {
    const clientRequest = request(
      { host: "127.0.0.1", port, path, method: "GET", headers: headers ?? {} },
      (response: IncomingMessage) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () =>
          resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(chunks).toString("utf8") }),
        );
      },
    );
    clientRequest.on("error", reject);
    clientRequest.end();
  });
}

interface Booted {
  readonly server: Server;
  readonly port: number;
}

async function bootApp(idp: Awaited<ReturnType<typeof startFakeIdp>>): Promise<Booted> {
  const store = createMemoryStore();
  const sessions = createSessionStore({ store, ttlSeconds: 3600 });
  const jwks = createJwksClient({ issuer: idp.issuer });
  const oidc = createOidcClient({
    jwks,
    clientId: idp.clientId,
    clientSecret: idp.clientSecret,
    apiClientId: "api-client",
    apiClientSecret: "api-secret",
  });
  const auth: AuthConfig = {
    disabled: false,
    issuer: idp.issuer,
    clientId: idp.clientId,
    clientSecret: idp.clientSecret,
    apiClientId: "api-client",
    apiClientSecret: "api-secret",
    allowedAudiences: [idp.clientId],
    publicBaseUrl: undefined,
    cookieSecure: false,
    sessionTtlSeconds: 3600,
    sharedAccessCode: undefined,
    adminSubjects: undefined,
  };
  const checker = createCredentialChecker({ config: auth, store, jwks, oidc, sessions });
  const routes = buildRouteTable({
    dailyReviewEnabled: true,
    auth,
    checker,
    authRoutes: { jwks, oidc, sessions },
    rateLimiter: createRateLimiter({ store, limit: 120, windowSeconds: 60 }),
  });
  const server = createAppServer({ routes, context: { store }, staticRoot: "/nonexistent" });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  return { server, port };
}

void describe("auth flow end to end", () => {
  void it("drives login -> callback -> me -> protected API -> logout", async () => {
    const idp = await startFakeIdp();
    const app = await bootApp(idp);
    const events: LogCall[] = [];
    setLogSink((call) => events.push(call));
    try {
      // 1. Anonymous: the protected verdict endpoint answers 401.
      const anonymous = await probe({ port: app.port, path: "/api/review-verdicts" });
      assert.equal(anonymous.status, 401);
      assert.equal((JSON.parse(anonymous.body) as { error: { code: string } }).error.code, "unauthorized");

      // 2. /auth/me anonymous answers 401.
      const meAnonymous = await probe({ port: app.port, path: "/auth/me" });
      assert.equal(meAnonymous.status, 401);

      // 3. /auth/login redirects to the IdP with code + PKCE + state + nonce.
      const login = await probe({ port: app.port, path: "/auth/login" });
      assert.equal(login.status, 302);
      const location = String(login.headers.location);
      const authorizeUrl = new URL(location);
      assert.equal(authorizeUrl.searchParams.get("response_type"), "code");
      assert.equal(authorizeUrl.searchParams.get("code_challenge_method"), "S256");
      assert.ok(authorizeUrl.searchParams.get("code_challenge") !== null);
      assert.ok(authorizeUrl.searchParams.get("state") !== null);
      assert.ok(authorizeUrl.searchParams.get("nonce") !== null);

      // 4. The callback with a bogus state is rejected.
      const badCallback = await probe({ port: app.port, path: "/auth/callback?code=x&state=bogus" });
      assert.equal(badCallback.status, 401);

      // 5. The real callback: the fake IdP token endpoint issues the
      // id_token; the app exchanges and sets the sid cookie.
      const state = authorizeUrl.searchParams.get("state") as string;
      // The fake IdP binds the login nonce into the id_token, like a real IdP.
      idp.setNextNonce(authorizeUrl.searchParams.get("nonce") as string);
      const callback = await probe({ port: app.port, path: `/auth/callback?code=fake-code&state=${state}` });
      assert.equal(callback.status, 302);
      const setCookie = String(callback.headers["set-cookie"]);
      assert.match(setCookie, /sid=[^;]+/);
      assert.match(setCookie, /HttpOnly/);
      assert.match(setCookie, /SameSite=Lax/);
      assert.doesNotMatch(setCookie, /Secure/); // cookieSecure=false in the harness config
      const sid = /sid=([^;]+)/.exec(setCookie)?.[1] as string;

      // 6. /auth/me with the cookie reports the identity.
      const me = await probe({ port: app.port, path: "/auth/me", headers: { cookie: `sid=${sid}` } });
      assert.equal(me.status, 200);
      const mePayload = JSON.parse(me.body) as { subject: string; name: string; via: string };
      assert.equal(mePayload.subject, "user-42");
      assert.equal(mePayload.name, "Test User");
      assert.equal(mePayload.via, "session");

      // 7. The protected API accepts the session cookie.
      const authed = await probe({ port: app.port, path: "/api/review-verdicts", headers: { cookie: `sid=${sid}` } });
      assert.equal(authed.status, 200);

      // 8. A Bearer JWT also opens the protected API.
      const jwt = idp.issueIdToken({
        iss: idp.issuer,
        aud: idp.clientId,
        sub: "machine-user",
        iat: Math.floor(Date.now() / 1000) - 5,
        nbf: Math.floor(Date.now() / 1000) - 5,
        exp: Math.floor(Date.now() / 1000) + 600,
      });
      const bearer = await probe({ port: app.port, path: "/api/review-verdicts", headers: { authorization: `Bearer ${jwt}` } });
      assert.equal(bearer.status, 200);

      // 9. A forged Bearer JWT is rejected with 401.
      const forged = idp.issueIdToken({
        iss: "https://evil.example",
        aud: idp.clientId,
        sub: "mallory",
        iat: Math.floor(Date.now() / 1000),
        nbf: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 600,
      });
      const forgedResult = await probe({ port: app.port, path: "/api/review-verdicts", headers: { authorization: `Bearer ${forged}` } });
      assert.equal(forgedResult.status, 401);

      // 9b. A Bearer PAT introspected by the IdP also opens the API,
      // with the identity bound to the token owner.
      idp.registerPat("pat-token-123", "pat-owner-7");
      const pat = await probe({ port: app.port, path: "/api/review-verdicts", headers: { authorization: "Bearer pat-token-123" } });
      assert.equal(pat.status, 200);
      const patMe = await probe({ port: app.port, path: "/auth/me", headers: { authorization: "Bearer pat-token-123" } });
      assert.equal(patMe.status, 200);
      assert.equal((JSON.parse(patMe.body) as { subject: string; via: string }).subject, "pat-owner-7");
      assert.equal((JSON.parse(patMe.body) as { via: string }).via, "pat");
      // An unknown PAT is introspected inactive and rejected.
      const unknownPat = await probe({ port: app.port, path: "/api/review-verdicts", headers: { authorization: "Bearer no-such-pat" } });
      assert.equal(unknownPat.status, 401);

      // 10. Logout destroys the session: the cookie no longer authenticates.
      const logout = await probe({ port: app.port, path: "/auth/logout", headers: { cookie: `sid=${sid}` } });
      assert.equal(logout.status, 302);
      assert.match(String(logout.headers["set-cookie"]), /Max-Age=0/);
      const afterLogout = await probe({ port: app.port, path: "/api/review-verdicts", headers: { cookie: `sid=${sid}` } });
      assert.equal(afterLogout.status, 401);

      // 11. The narration events of the flow are pinned, in order.
      const narration = events.map((call) => call.event);
      const loginIndex = narration.indexOf("auth.login.redirect");
      const createdIndex = narration.indexOf("auth.session.created");
      const destroyedIndex = narration.indexOf("auth.session.destroyed");
      assert.ok(loginIndex !== -1, "auth.login.redirect must be logged");
      assert.ok(createdIndex > loginIndex, "auth.session.created must follow the login redirect");
      assert.ok(destroyedIndex > createdIndex, "auth.session.destroyed must follow the session creation");
      const created = events[createdIndex] as LogCall;
      assert.equal((created.fields as { subject?: string }).subject, "user-42");
      // The credential checker narrates every accepted credential kind.
      assert.ok(narration.includes("auth.session.accepted"), "auth.session.accepted must be logged");
      assert.ok(narration.includes("auth.jwt.accepted"), "auth.jwt.accepted must be logged");
      const patAccepted = events.find((call) => call.event === "auth.pat.accepted");
      assert.ok(patAccepted !== undefined, "auth.pat.accepted must be logged");
      assert.equal((patAccepted.fields as { subject?: string }).subject, "pat-owner-7");
    } finally {
      setLogSink(undefined);
      await new Promise<void>((resolve) => app.server.close(() => resolve()));
      await idp.close();
    }
  });
});
