import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { request } from "node:http";
import type { IncomingMessage } from "node:http";
import type { Server } from "node:http";
import { testAuthDeps } from "../server/authStubs.ts";
import { ALPHA_SOURCE, testCorpus } from "../server/corpusStubs.ts";
import { buildRouteTable } from "../../server/infrastructure/routes/table.ts";
import { createAppServer } from "../../server/infrastructure/server.ts";
import { createCredentialChecker } from "../../server/infrastructure/auth/credentials.ts";
import type { AuthConfig } from "../../server/models/settings.ts";
import type { JwksClient } from "../../server/infrastructure/auth/jwks.ts";
import type { OidcClient } from "../../server/infrastructure/auth/oidc.ts";
import { setLogSink } from "../../server/infrastructure/logger.ts";

// Wire tests of the layer API (issue 23): whoami answers the resolved
// identity, the two layer listing routes serve the boot-time catalog
// behind the credential middleware, the name rule answers a truthful
// 400/404 pair, the wrong verb answers a pattern-aware 405, and with
// auth enabled every layer route answers 401 without a credential -
// read-only at birth: no write path exists to test yet.

interface ProbeResult {
  readonly status: number;
  readonly body: string;
  readonly allow: string | undefined;
}

function probe(options: { readonly port: number; readonly path: string; readonly method?: string }): Promise<ProbeResult> {
  const { port, path, method = "GET" } = options;
  return new Promise((resolve, reject) => {
    const clientRequest = request({ host: "127.0.0.1", port, path, method }, (response: IncomingMessage) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () =>
        resolve({
          status: response.statusCode ?? 0,
          body: Buffer.concat(chunks).toString("utf8"),
          allow: response.headers.allow,
        }),
      );
    });
    clientRequest.on("error", reject);
    clientRequest.end();
  });
}

const ENABLED_AUTH: AuthConfig = {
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
  sharedAccessCode: undefined,
  adminSubjects: undefined,
};

/** A Jwks double that never verifies: the 401 tests carry no bearer at all. */
function fakeJwks(): JwksClient {
  return {
    metadata: () => Promise.reject(new Error("no metadata in this harness")),
    getKey: () => Promise.reject(new Error("no keys in this harness")),
  };
}

/** An OIDC double that introspects nothing as active. */
function fakeOidc(): OidcClient {
  return {
    authorizeUrl: () => Promise.reject(new Error("no login in this harness")),
    exchangeCode: () => Promise.reject(new Error("no login in this harness")),
    introspect: () => Promise.resolve({ active: false, subject: undefined }),
    endSessionUrl: () => Promise.reject(new Error("no logout in this harness")),
  };
}

void describe("layer API over real HTTP", () => {
  const corpus = testCorpus();
  const staticRoot = mkdtempSync(join(tmpdir(), "static-root-"));
  const secondStaticRoot = mkdtempSync(join(tmpdir(), "static-root-"));
  const devDeps = testAuthDeps();
  const authDeps = testAuthDeps();
  const devServer: Server = createAppServer({
    routes: buildRouteTable({ ...devDeps, corpus: corpus.catalog, dailyReviewEnabled: false }),
    context: { store: devDeps.store },
    staticRoot,
  });
  const authedChecker = createCredentialChecker({
    config: ENABLED_AUTH,
    store: authDeps.store,
    jwks: fakeJwks(),
    oidc: fakeOidc(),
    sessions: authDeps.authRoutes.sessions,
  });
  const authServer: Server = createAppServer({
    routes: buildRouteTable({
      dailyReviewEnabled: false,
      auth: ENABLED_AUTH,
      checker: authedChecker,
      authRoutes: { jwks: fakeJwks(), oidc: fakeOidc(), sessions: authDeps.authRoutes.sessions },
      rateLimiter: authDeps.rateLimiter,
      corpus: corpus.catalog,
    }),
    context: { store: authDeps.store },
    staticRoot: secondStaticRoot,
  });
  let devPort = 0;
  let authPort = 0;

  before(async () => {
    setLogSink(() => {});
    await Promise.all([
      new Promise<void>((resolve) => devServer.listen(0, "127.0.0.1", resolve)),
      new Promise<void>((resolve) => authServer.listen(0, "127.0.0.1", resolve)),
    ]);
    const devAddress = devServer.address();
    const authAddress = authServer.address();
    assert.notEqual(devAddress, null);
    assert.notEqual(authAddress, null);
    assert.equal(typeof devAddress, "object");
    assert.equal(typeof authAddress, "object");
    // Justification: both servers were just bound to TCP ports.
    devPort = (devAddress as { port: number }).port;
    authPort = (authAddress as { port: number }).port;
  });

  after(() => {
    setLogSink(undefined);
    devServer.close();
    authServer.close();
    corpus.cleanup();
    rmSync(staticRoot, { recursive: true, force: true });
    rmSync(secondStaticRoot, { recursive: true, force: true });
  });

  void it("answers whoami with the resolved identity (the development identity here)", async () => {
    const result = await probe({ port: devPort, path: "/api/whoami" });
    assert.equal(result.status, 200);
    assert.deepEqual(JSON.parse(result.body), { subject: "dev-local", name: "Local developer", email: null, via: "session" });
  });

  void it("lists the built-in layers sorted by name", async () => {
    const result = await probe({ port: devPort, path: "/api/layers" });
    assert.equal(result.status, 200);
    assert.deepEqual(JSON.parse(result.body), {
      layers: [
        { name: "alpha", builtIn: true },
        { name: "beta", builtIn: true },
      ],
    });
  });

  void it("serves one layer with the source of the file that writes it", async () => {
    const result = await probe({ port: devPort, path: "/api/layers/alpha" });
    assert.equal(result.status, 200);
    assert.deepEqual(JSON.parse(result.body), { name: "alpha", builtIn: true, source: ALPHA_SOURCE });
  });

  void it("answers a name the grammar cannot write with a truthful 400", async () => {
    for (const path of ["/api/layers/not%20a%20name", "/api/layers/1abc", "/api/layers/%25"]) {
      const result = await probe({ port: devPort, path });
      assert.equal(result.status, 400, path);
      const payload: unknown = JSON.parse(result.body);
      assert.equal((payload as { error: { code: string } }).error.code, "invalid-layer-name");
    }
  });

  void it("answers a well-formed but absent layer with a truthful 404", async () => {
    const result = await probe({ port: devPort, path: "/api/layers/unknown-layer" });
    assert.equal(result.status, 404);
    const payload: unknown = JSON.parse(result.body);
    assert.equal((payload as { error: { code: string } }).error.code, "not-found");
  });

  void it("answers a wrong verb with a pattern-aware 405 and the allow header", async () => {
    const result = await probe({ port: devPort, path: "/api/layers/alpha", method: "DELETE" });
    assert.equal(result.status, 405);
    // Issue 30: the publish verb moved to /api/layers/:owner/:name, so
    // a bare layer name carries the read verb alone (HEAD answered as GET).
    assert.equal(result.allow, "GET, HEAD");
  });

  void it("answers 401 on every layer route when no credential is presented", async () => {
    for (const path of ["/api/whoami", "/api/layers", "/api/layers/alpha"]) {
      const result = await probe({ port: authPort, path });
      assert.equal(result.status, 401, path);
      const payload: unknown = JSON.parse(result.body);
      assert.equal((payload as { error: { code: string } }).error.code, "unauthorized");
    }
  });
});
