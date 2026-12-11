import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { request } from "node:http";
import type { IncomingMessage } from "node:http";
import type { Server } from "node:http";
import { createAppServer } from "../../server/infrastructure/server.ts";
import { buildRouteTable } from "../../server/infrastructure/routes/table.ts";
import { createJwksClient } from "../../server/infrastructure/auth/jwks.ts";
import { createOidcClient } from "../../server/infrastructure/auth/oidc.ts";
import { createSessionStore } from "../../server/infrastructure/auth/sessions.ts";
import { createCredentialChecker } from "../../server/infrastructure/auth/credentials.ts";
import { createMemoryStore } from "../../server/infrastructure/store/memory.ts";
import { createRateLimiter } from "../../server/services/rateLimit.ts";
import type { AuthConfig } from "../../server/models/settings.ts";
import type { FakeIdp } from "../server/fakeIdp.ts";
import { startFakeIdp } from "../server/fakeIdp.ts";

// The server contract harness (issue 26): one matrix over the routes
// that exist today - the auth matrix (anonymous 401 plus the three
// accepted credentials), the status-code matrix (400/401/403/404/405/
// 409/413/429 with their typed codes), and the retry behavior of a
// spent budget (Retry-After honored, retried reads identical,
// retransmitted writes still append-only). The layers, SSE and
// editor-session sections of the issue belong to their own milestones
// and are pinned here as truthful 404s until they land: /api/layers
// and /api/layers/petri with issue 23 (PR #108 in flight), the SSE
// /api/generate with issue 56 (M9), /api/editor-sessions with issue
// 41 (M7) - each pin below fails the day its route lands, by design.

interface ProbeResult {
  readonly status: number;
  readonly headers: IncomingMessage["headers"];
  readonly body: string;
}

function probe(options: {
  readonly port: number;
  readonly path: string;
  readonly method?: string;
  readonly body?: string;
  readonly headers?: Record<string, string>;
}): Promise<ProbeResult> {
  const { port, path, method = "GET", body, headers = {} } = options;
  return new Promise((resolve, reject) => {
    const clientRequest = request({ host: "127.0.0.1", port, path, method, headers }, (response: IncomingMessage) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () =>
        resolve({
          status: response.statusCode ?? 0,
          headers: response.headers,
          body: Buffer.concat(chunks).toString("utf8"),
        }),
      );
    });
    clientRequest.on("error", reject);
    clientRequest.end(body);
  });
}

/** One app server of the contract matrix, wired like the composition root. */
interface ContractServer {
  readonly server: Server;
  readonly port: number;
}

/** Fields of bootContractServer. */
interface BootContractServerOptions {
  readonly idp: FakeIdp;
  /** The per-identity budget of the verdict routes on this server. */
  readonly limit: number;
  /** Injectable clock in seconds; the real clock when absent. */
  readonly now?: () => number;
}

/** Boots one auth-enabled app server against the shared fake IdP. */
async function bootContractServer(options: BootContractServerOptions): Promise<ContractServer> {
  const { idp, limit } = options;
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
  const server = createAppServer({
    routes: buildRouteTable({
      dailyReviewEnabled: true,
      auth,
      checker,
      authRoutes: { jwks, oidc, sessions },
      rateLimiter: createRateLimiter({
        store,
        limit,
        windowSeconds: 60,
        ...(options.now === undefined ? {} : { now: options.now }),
      }),
    }),
    context: { store },
    staticRoot: "/nonexistent",
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  return { server, port };
}

/** Drives login -> callback on one server and returns the sid cookie value. */
async function sidViaLoginCallback(options: { readonly idp: FakeIdp; readonly port: number }): Promise<string> {
  const { idp, port } = options;
  const login = await probe({ port, path: "/auth/login" });
  assert.equal(login.status, 302);
  const authorizeUrl = new URL(String(login.headers.location));
  const state = authorizeUrl.searchParams.get("state") as string;
  idp.setNextNonce(authorizeUrl.searchParams.get("nonce") as string);
  const callback = await probe({ port, path: `/auth/callback?code=fake-code&state=${state}` });
  assert.equal(callback.status, 302);
  return /sid=([^;]+)/.exec(String(callback.headers["set-cookie"]))?.[1] as string;
}

void describe("the server contract (issue 26)", () => {
  let idp: FakeIdp;
  let matrix: ContractServer;
  let retry: ContractServer;
  let retryClock = 1000;

  before(async () => {
    idp = await startFakeIdp();
    matrix = await bootContractServer({ idp, limit: 30 });
    retry = await bootContractServer({ idp, limit: 3, now: () => retryClock });
  });

  after(async () => {
    await new Promise<void>((resolve) => matrix.server.close(() => resolve()));
    await new Promise<void>((resolve) => retry.server.close(() => resolve()));
    await idp.close();
  });

  void describe("the auth matrix", () => {
    void it("answers anonymous requests with the typed 401 and its exact contract message", async () => {
      const anonymous = await probe({ port: matrix.port, path: "/api/review-verdicts" });
      assert.equal(anonymous.status, 401);
      assert.deepEqual(JSON.parse(anonymous.body), {
        error: {
          code: "unauthorized",
          message: "no acceptable credential: sid cookie, Bearer JWT, Bearer PAT or x-access-code header required",
        },
      });
    });

    void it("accepts the sid cookie earned through the login/callback flow", async () => {
      const sid = await sidViaLoginCallback({ idp, port: matrix.port });
      const me = await probe({ port: matrix.port, path: "/auth/me", headers: { cookie: `sid=${sid}` } });
      assert.equal(me.status, 200);
      const payload = JSON.parse(me.body) as { subject: string; via: string };
      assert.equal(payload.subject, "user-42");
      assert.equal(payload.via, "session");
    });

    void it("accepts a Bearer JWT verified against the IdP's JWKS", async () => {
      const now = Math.floor(Date.now() / 1000);
      const jwt = idp.issueIdToken({
        iss: idp.issuer,
        aud: idp.clientId,
        sub: "jwt-subject",
        name: "Contract JWT",
        email: "jwt@example.fr",
        iat: now,
        nbf: now - 5,
        exp: now + 3600,
      });
      const me = await probe({ port: matrix.port, path: "/auth/me", headers: { authorization: `Bearer ${jwt}` } });
      assert.equal(me.status, 200);
      const payload = JSON.parse(me.body) as { subject: string; via: string };
      assert.equal(payload.subject, "jwt-subject");
      assert.equal(payload.via, "jwt");
    });

    void it("accepts a Bearer PAT validated by introspection", async () => {
      idp.registerPat("contract-pat-token", "pat-owner-9");
      const me = await probe({
        port: matrix.port,
        path: "/auth/me",
        headers: { authorization: "Bearer contract-pat-token" },
      });
      assert.equal(me.status, 200);
      const payload = JSON.parse(me.body) as { subject: string; via: string };
      assert.equal(payload.subject, "pat-owner-9");
      assert.equal(payload.via, "pat");
    });
  });

  void describe("the status-code matrix", () => {
    let sid = "";

    before(async () => {
      sid = await sidViaLoginCallback({ idp, port: matrix.port });
    });

    void it("answers a malformed percent-encoded path with 400 malformed-path", async () => {
      const malformed = await probe({ port: matrix.port, path: "/%" });
      assert.equal(malformed.status, 400);
      const payload = JSON.parse(malformed.body) as { error: { code: string } };
      assert.equal(payload.error.code, "malformed-path");
    });

    void it("answers an invalid verdict payload with 400 invalid-verdict", async () => {
      const invalid = await probe({
        port: matrix.port,
        path: "/api/review-verdicts",
        method: "POST",
        headers: { cookie: `sid=${sid}` },
        body: JSON.stringify({ test_id: "contract-invalid-1" }),
      });
      assert.equal(invalid.status, 400);
      const payload = JSON.parse(invalid.body) as { error: { code: string } };
      assert.equal(payload.error.code, "invalid-verdict");
    });

    void it("answers malformed pagination with 400 invalid-pagination", async () => {
      const invalid = await probe({
        port: matrix.port,
        path: "/api/review-verdicts?limit=abc",
        headers: { cookie: `sid=${sid}` },
      });
      assert.equal(invalid.status, 400);
      const payload = JSON.parse(invalid.body) as { error: { code: string } };
      assert.equal(payload.error.code, "invalid-pagination");
    });

    void it("answers a non-JSON body with 400 invalid-json", async () => {
      const invalid = await probe({
        port: matrix.port,
        path: "/api/review-verdicts",
        method: "POST",
        headers: { cookie: `sid=${sid}` },
        body: "{",
      });
      assert.equal(invalid.status, 400);
      const payload = JSON.parse(invalid.body) as { error: { code: string } };
      assert.equal(payload.error.code, "invalid-json");
    });

    void it("answers a path escaping the static root with 403 - the only 403 of the contract", async () => {
      const traversal = await probe({ port: matrix.port, path: "/%2e%2e/etc/passwd" });
      assert.equal(traversal.status, 403);
      const payload = JSON.parse(traversal.body) as { error: { code: string } };
      assert.equal(payload.error.code, "forbidden");
      // The guard is static-only: an API path with the same shape never
      // 403s, it answers the truthful unknown-route 404.
      const apiShaped = await probe({ port: matrix.port, path: "/api/%2e%2e/etc/passwd" });
      assert.equal(apiShaped.status, 404);
      const apiPayload = JSON.parse(apiShaped.body) as { error: { code: string } };
      assert.equal(apiPayload.error.code, "not-found");
    });

    void it("pins the truthful 404s of the routes that do not exist yet", async () => {
      // Each pin fails the day its route lands, by design: the layers
      // routes with issue 23 (PR #108 in flight), the SSE generation
      // route with issue 56 (M9), the editor sessions with issue 41
      // (M7). Until then, their absence is part of the contract.
      const absent = [
        "/api/whoami",
        "/api/layers",
        "/api/layers/petri",
        "/api/generate",
        "/api/editor-sessions",
      ];
      for (const path of absent) {
        const answer = await probe({ port: matrix.port, path, headers: { cookie: `sid=${sid}` } });
        assert.equal(answer.status, 404, path);
        assert.deepEqual(JSON.parse(answer.body), { error: { code: "not-found", message: "unknown API route" } });
      }
    });

    void it("answers a known path under the wrong verb with 405 and its Allow header", async () => {
      const deleted = await probe({ port: matrix.port, path: "/api/review-verdicts", method: "DELETE" });
      assert.equal(deleted.status, 405);
      assert.equal(String(deleted.headers.allow), "GET, HEAD, POST");
      const put = await probe({ port: matrix.port, path: "/auth/me", method: "PUT" });
      assert.equal(put.status, 405);
      assert.equal(String(put.headers.allow), "GET, HEAD");
    });

    void it("answers a re-recorded verdict with 409 verdict-already-recorded", async () => {
      const body = JSON.stringify({ test_id: "pr-260-1", pull_request: 260, verdict: "accepted" });
      const headers = { cookie: `sid=${sid}` };
      const first = await probe({ port: matrix.port, path: "/api/review-verdicts", method: "POST", headers, body });
      assert.equal(first.status, 201);
      const again = await probe({ port: matrix.port, path: "/api/review-verdicts", method: "POST", headers, body });
      assert.equal(again.status, 409);
      const payload = JSON.parse(again.body) as { error: { code: string } };
      assert.equal(payload.error.code, "verdict-already-recorded");
    });

    void it("answers a body over the limit with 413 payload-too-large", async () => {
      const oversized = await probe({
        port: matrix.port,
        path: "/api/review-verdicts",
        method: "POST",
        headers: { cookie: `sid=${sid}` },
        body: "x".repeat(1024 * 1024 + 1),
      });
      assert.equal(oversized.status, 413);
      const payload = JSON.parse(oversized.body) as { error: { code: string } };
      assert.equal(payload.error.code, "payload-too-large");
    });
  });

  void describe("the retry behavior", () => {
    let sid = "";

    before(async () => {
      sid = await sidViaLoginCallback({ idp, port: retry.port });
    });

    void it("spends the tight budget, answers 429 with Retry-After, and honors the retry", async () => {
      const headers = { cookie: `sid=${sid}` };
      // Window [960, 1020): three requests fit, the fourth is limited.
      const posted = [];
      for (let index = 1; index <= 3; index += 1) {
        posted.push(
          await probe({
            port: retry.port,
            path: "/api/review-verdicts",
            method: "POST",
            headers,
            body: JSON.stringify({ test_id: `pr-260-${index + 1}`, pull_request: 260, verdict: "accepted" }),
          }),
        );
      }
      assert.deepEqual(posted.map((answer) => answer.status), [201, 201, 201]);
      const fourth = await probe({
        port: retry.port,
        path: "/api/review-verdicts",
        method: "POST",
        headers,
        body: JSON.stringify({ test_id: "pr-260-5", pull_request: 260, verdict: "accepted" }),
      });
      assert.equal(fourth.status, 429);
      assert.equal(String(fourth.headers["retry-after"]), "20");
      const limited = JSON.parse(fourth.body) as { error: { code: string } };
      assert.equal(limited.error.code, "rate-limited");
      // The client honors the Retry-After: the window rolls over at
      // 1020, the same retransmitted POST is accepted then.
      retryClock = 1020;
      const retried = await probe({
        port: retry.port,
        path: "/api/review-verdicts",
        method: "POST",
        headers,
        body: JSON.stringify({ test_id: "pr-260-5", pull_request: 260, verdict: "accepted" }),
      });
      assert.equal(retried.status, 201);
    });

    void it("never spends anyone's budget on an anonymous request", async () => {
      // Window [1020, 1080) already holds the retried r4; r5 and r6
      // spend the rest of the budget, r7 meets the 429.
      const headers = { cookie: `sid=${sid}` };
      const fifth = await probe({
        port: retry.port,
        path: "/api/review-verdicts",
        method: "POST",
        headers,
        body: JSON.stringify({ test_id: "pr-260-6", pull_request: 260, verdict: "accepted" }),
      });
      assert.equal(fifth.status, 201);
      const sixth = await probe({
        port: retry.port,
        path: "/api/review-verdicts",
        method: "POST",
        headers,
        body: JSON.stringify({ test_id: "pr-260-7", pull_request: 260, verdict: "accepted" }),
      });
      assert.equal(sixth.status, 201);
      const seventh = await probe({
        port: retry.port,
        path: "/api/review-verdicts",
        method: "POST",
        headers,
        body: JSON.stringify({ test_id: "pr-260-8", pull_request: 260, verdict: "accepted" }),
      });
      assert.equal(seventh.status, 429);
      // Anonymous is still 401, never 429: the credential check runs
      // before the budget, so an anonymous request spends nothing.
      const anonymous = await probe({
        port: retry.port,
        path: "/api/review-verdicts",
        method: "POST",
        body: JSON.stringify({ test_id: "pr-260-9", pull_request: 260, verdict: "accepted" }),
      });
      assert.equal(anonymous.status, 401);
    });

    void it("answers retried reads identically", async () => {
      // Fresh window [1080, 1140): two GETs of the same page must be
      // byte-identical - a retried read never changes the answer.
      retryClock = 1080;
      const headers = { cookie: `sid=${sid}` };
      const first = await probe({ port: retry.port, path: "/api/review-verdicts", headers });
      const second = await probe({ port: retry.port, path: "/api/review-verdicts", headers });
      assert.equal(first.status, 200);
      assert.equal(second.status, 200);
      assert.equal(first.body, second.body);
    });

    void it("answers a retransmitted write after the window with 409, never a duplicate row", async () => {
      // Fresh window [1140, 1200): retransmitting the very first
      // accepted POST is a conflict - the verdict is already recorded,
      // the store is append-only whatever the window.
      retryClock = 1140;
      const retransmit = await probe({
        port: retry.port,
        path: "/api/review-verdicts",
        method: "POST",
        headers: { cookie: `sid=${sid}` },
        body: JSON.stringify({ test_id: "pr-260-2", pull_request: 260, verdict: "accepted" }),
      });
      assert.equal(retransmit.status, 409);
      const payload = JSON.parse(retransmit.body) as { error: { code: string } };
      assert.equal(payload.error.code, "verdict-already-recorded");
    });
  });
});
