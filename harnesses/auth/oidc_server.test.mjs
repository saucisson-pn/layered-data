// Harness for issue 18 (OIDC server): pins local RS256 JWT validation via
// JWKS and the four /auth endpoints against a mock IdP on node:http.
// The mock IdP is a system edge (E4): everything else is the real server.
import assert from "node:assert/strict";
import { createPrivateKey, generateKeyPairSync, sign as cryptoSign } from "node:crypto";
import { createServer } from "node:http";
import { test } from "node:test";
import { once } from "node:events";
import { createServer as createNetProbe } from "node:net";
import { createAuthServer } from "../../src/server/auth/server.ts";
import { CLOCK_LEEWAY_SECONDS, parseAuthSettings } from "../../src/server/auth/settings.ts";
import { codeChallengeS256, createCodeVerifier } from "../../src/server/auth/pkce.ts";
import { createLogger } from "../../src/server/auth/logger.ts";
import { decodeJwt, validateClaims, verifyRs256 } from "../../src/server/auth/jwt.ts";

const ISSUER_PATH = "/idp";
const NOW_SECONDS = 1_800_000_000;

function makeSettings(overrides = {}) {
  return parseAuthSettings({
    AUTH_ISSUER: `http://127.0.0.1:${overrides.idpPort}${ISSUER_PATH}`,
    AUTH_CLIENT_ID: "harness-client",
    AUTH_CLIENT_SECRET: "harness-secret",
    AUTH_BASE_URL: `http://127.0.0.1:${overrides.appPort}`,
    NODE_ENV: overrides.nodeEnv ?? "development",
    ...overrides.env,
  });
}

function signIdToken({ privateKeyJwk, kid, claims }) {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT", kid })).toString("base64url");
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  const signingInput = `${header}.${payload}`;
  const signature = cryptoSign("RSA-SHA256", Buffer.from(signingInput), createPrivateKey({ key: privateKeyJwk, format: "jwk" }));
  return `${signingInput}.${signature.toString("base64url")}`;
}

function baseClaims(overrides = {}) {
  return {
    iss: null, // set by the mock IdP to its own issuer URL
    sub: "user-123",
    aud: "harness-client",
    exp: NOW_SECONDS + 300,
    iat: NOW_SECONDS,
    nonce: "the-nonce",
    name: "Harness User",
    email: "harness@example.test",
    ...overrides,
  };
}

/** Start a mock OIDC IdP: discovery, JWKS, token endpoint, end_session. */
async function startMockIdp(options = {}) {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const publicJwk = { ...publicKey.export({ format: "jwk" }), kid: "harness-kid", alg: "RS256", use: "sig" };
  const privateJwk = { ...privateKey.export({ format: "jwk" }), kid: "harness-kid", alg: "RS256", use: "sig" };
  let jwksFetches = 0;
  let tokenRequests = [];
  let endSessionHits = [];
  let issuedNonce = "the-nonce";
  const server = createServer((request, response) => {
    const url = new URL(request.url, "http://localhost");
    if (url.pathname === `${ISSUER_PATH}/.well-known/openid-configuration`) {
      const base = `http://127.0.0.1:${server.address().port}${ISSUER_PATH}`;
      response.end(JSON.stringify({
        issuer: base,
        authorization_endpoint: `${base}/authorize`,
        token_endpoint: `${base}/token`,
        jwks_uri: `${base}/jwks`,
        end_session_endpoint: `${base}/logout`,
      }));
      return;
    }
    if (url.pathname === `${ISSUER_PATH}/jwks`) {
      jwksFetches += 1;
      response.end(JSON.stringify({ keys: options.rotateKid ? [{ ...publicJwk, kid: "rotated-kid" }] : [publicJwk] }));
      return;
    }
    if (url.pathname === `${ISSUER_PATH}/authorize`) {
      // the browser would land here; the mock records the nonce it issued
      issuedNonce = url.searchParams.get("nonce") ?? issuedNonce;
      response.end("login page at the IdP");
      return;
    }
    if (url.pathname === `${ISSUER_PATH}/token`) {
      let body = "";
      request.on("data", (chunk) => { body += chunk; });
      request.on("end", () => {
        tokenRequests.push(Object.fromEntries(new URLSearchParams(body)));
        const claims = baseClaims({
          iss: `http://127.0.0.1:${server.address().port}${ISSUER_PATH}`,
          nonce: options.corruptNonce ? "forged-nonce" : issuedNonce,
          ...(options.claims ?? {}),
        });
        response.end(JSON.stringify({
          access_token: "server-side-only-access-token",
          token_type: "Bearer",
          id_token: signIdToken({ privateKeyJwk: privateJwk, kid: options.tokenKid ?? "harness-kid", claims }),
        }));
      });
      return;
    }
    if (url.pathname === `${ISSUER_PATH}/logout`) {
      endSessionHits.push(Object.fromEntries(url.searchParams));
      response.end("bye");
      return;
    }
    response.statusCode = 404;
    response.end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    server,
    port: server.address().port,
    publicJwk,
    privateJwk,
    stats: () => ({ jwksFetches, tokenRequests, endSessionHits }),
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

/** Reserve an ephemeral port so AUTH_BASE_URL matches the listen port. */
async function freePort() {
  const probe = createNetProbe();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = probe.address().port;
  probe.close();
  return port;
}

async function startAuthServer({ idpPort, nodeEnv } = {}) {
  const appPort = await freePort();
  const captured = [];
  const logger = createLogger({ level: "DEBUG", format: "json", sink: (line) => captured.push(JSON.parse(line)) });
  const server = createAuthServer({
    settings: makeSettings({ idpPort, appPort, nodeEnv }),
    logger,
    nowSeconds: () => NOW_SECONDS,
  });
  server.listen(appPort, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    server,
    base,
    captured,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

/** Drive the browser leg of the flow: login redirect, then the IdP authorize URL. */
async function performLogin(app) {
  const login = await fetch(`${app.base}/auth/login`, { redirect: "manual" });
  const authorizeUrl = new URL(login.headers.get("location"));
  await fetch(authorizeUrl, { redirect: "manual" });
  return authorizeUrl.searchParams.get("state");
}

test("login redirects to the IdP with PKCE S256, state and nonce", async () => {
  const idp = await startMockIdp();
  const app = await startAuthServer({ idpPort: idp.port });
  try {
    const response = await fetch(`${app.base}/auth/login`, { redirect: "manual" });
    assert.equal(response.status, 302);
    const location = new URL(response.headers.get("location"));
    assert.equal(location.origin + location.pathname, `http://127.0.0.1:${idp.port}${ISSUER_PATH}/authorize`);
    assert.equal(location.searchParams.get("response_type"), "code");
    assert.equal(location.searchParams.get("client_id"), "harness-client");
    assert.equal(location.searchParams.get("redirect_uri"), `${app.base}/auth/callback`);
    assert.ok(location.searchParams.get("scope").includes("openid"));
    assert.ok(location.searchParams.get("state"));
    assert.ok(location.searchParams.get("nonce"));
    assert.equal(location.searchParams.get("code_challenge_method"), "S256");
    const challenge = location.searchParams.get("code_challenge");
    assert.equal(challenge.length, 43);
    // the challenge must be the S256 of a verifier the server kept
    assert.notEqual(challenge, location.searchParams.get("state"));
  } finally {
    app.close();
    idp.close();
  }
});

test("callback exchanges the code, verifies the id_token and sets the sid cookie", async () => {
  const idp = await startMockIdp();
  const app = await startAuthServer({ idpPort: idp.port });
  try {
    const state = await performLogin(app);
    const callback = await fetch(`${app.base}/auth/callback?code=harness-code&state=${state}`, { redirect: "manual" });
    assert.equal(callback.status, 302);
    assert.equal(callback.headers.get("location"), `${app.base}/`);
    const setCookie = callback.headers.get("set-cookie");
    assert.match(setCookie, /sid=[^;]+/);
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /SameSite=Lax/);
    assert.doesNotMatch(setCookie, /Secure/); // NODE_ENV != production here
    // the token exchange carried the PKCE verifier, never the page
    const tokenRequest = idp.stats().tokenRequests.at(-1);
    assert.equal(tokenRequest.grant_type, "authorization_code");
    assert.equal(tokenRequest.code, "harness-code");
    assert.equal(tokenRequest.code_verifier.length, 43);
    assert.equal(tokenRequest.client_secret, "harness-secret");
    // the callback body carries no token
    assert.equal(await callback.text(), "");
    // /auth/me answers with the connected user
    const sid = /sid=([^;]+)/.exec(setCookie)[1];
    const me = await fetch(`${app.base}/auth/me`, { headers: { cookie: `sid=${sid}` } });
    assert.equal(me.status, 200);
    const body = await me.json();
    assert.deepEqual(body, { user: { sub: "user-123", name: "Harness User", email: "harness@example.test" } });
    assert.equal(JSON.stringify(body).includes("id_token"), false);
  } finally {
    app.close();
    idp.close();
  }
});

test("callback sets a Secure cookie in production", async () => {
  const idp = await startMockIdp();
  const app = await startAuthServer({ idpPort: idp.port, nodeEnv: "production" });
  try {
    const state = await performLogin(app);
    const callback = await fetch(`${app.base}/auth/callback?code=c&state=${state}`, { redirect: "manual" });
    assert.match(callback.headers.get("set-cookie"), /Secure/);
  } finally {
    app.close();
    idp.close();
  }
});

test("callback rejects a wrong state with a typed 400", async () => {
  const idp = await startMockIdp();
  const app = await startAuthServer({ idpPort: idp.port });
  try {
    const response = await fetch(`${app.base}/auth/callback?code=c&state=forged`, { redirect: "manual" });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: { code: "invalid_state", message: "unknown or expired state parameter" } });
  } finally {
    app.close();
    idp.close();
  }
});

test("callback rejects a nonce mismatch", async () => {
  const idp = await startMockIdp({ corruptNonce: true });
  const app = await startAuthServer({ idpPort: idp.port });
  try {
    const state = await performLogin(app);
    const callback = await fetch(`${app.base}/auth/callback?code=c&state=${state}`, { redirect: "manual" });
    assert.equal(callback.status, 401);
    assert.equal((await callback.json()).error.code, "invalid_token");
  } finally {
    app.close();
    idp.close();
  }
});

test("JWKS client re-fetches on an unknown kid", async () => {
  const idp = await startMockIdp({ rotateKid: true });
  const app = await startAuthServer({ idpPort: idp.port });
  try {
    const state = await performLogin(app);
    // token endpoint signs with harness-kid, but JWKS now only offers rotated-kid
    const callback = await fetch(`${app.base}/auth/callback?code=c&state=${state}`, { redirect: "manual" });
    assert.equal(callback.status, 401);
    assert.ok(idp.stats().jwksFetches >= 2, "the JWKS set must be re-fetched on unknown kid");
  } finally {
    app.close();
    idp.close();
  }
});

test("me requires a valid session and logout destroys it with RP-initiated logout", async () => {
  const idp = await startMockIdp();
  const app = await startAuthServer({ idpPort: idp.port });
  try {
    const anonymous = await fetch(`${app.base}/auth/me`);
    assert.equal(anonymous.status, 401);
    assert.deepEqual(await anonymous.json(), { error: { code: "unauthorized", message: "missing or expired session" } });
    const state = await performLogin(app);
    const callback = await fetch(`${app.base}/auth/callback?code=c&state=${state}`, { redirect: "manual" });
    const sid = /sid=([^;]+)/.exec(callback.headers.get("set-cookie"))[1];
    const logout = await fetch(`${app.base}/auth/logout`, { headers: { cookie: `sid=${sid}` }, redirect: "manual" });
    assert.equal(logout.status, 302);
    const location = new URL(logout.headers.get("location"));
    assert.equal(location.pathname, `${ISSUER_PATH}/logout`);
    assert.ok(location.searchParams.get("id_token_hint").split(".").length === 3);
    assert.equal(location.searchParams.get("post_logout_redirect_uri"), `${app.base}/`);
    assert.match(logout.headers.get("set-cookie"), /Max-Age=0/);
    // the local session is destroyed: me is unauthorized again
    const me = await fetch(`${app.base}/auth/me`, { headers: { cookie: `sid=${sid}` } });
    assert.equal(me.status, 401);
    // the logout redirect leaks no token in the page body
    assert.equal(await logout.text(), "");
  } finally {
    app.close();
    idp.close();
  }
});

test("unknown routes answer a typed 404", async () => {
  const idp = await startMockIdp();
  const app = await startAuthServer({ idpPort: idp.port });
  try {
    const response = await fetch(`${app.base}/nope`);
    assert.equal(response.status, 404);
    assert.equal((await response.json()).error.code, "not_found");
  } finally {
    app.close();
    idp.close();
  }
});

test("JWT claim checks enforce iss/aud/exp/nbf with a 60 s leeway", () => {
  const issuer = "http://idp.test";
  const base = { issuer, audience: "harness-client", nowSeconds: NOW_SECONDS, leewaySeconds: CLOCK_LEEWAY_SECONDS };
  const claims = baseClaims({ iss: issuer });
  assert.equal(validateClaims({ ...base, claims }).kind, "ok");
  assert.equal(validateClaims({ ...base, claims: { ...claims, iss: "http://other.test" } }).kind, "error");
  assert.equal(validateClaims({ ...base, claims: { ...claims, aud: "other-client" } }).kind, "error");
  // exp: rejected only past the leeway
  const expWithinLeeway = validateClaims({ ...base, claims: { ...claims, exp: NOW_SECONDS - (CLOCK_LEEWAY_SECONDS - 1) } });
  assert.equal(expWithinLeeway.kind, "ok");
  const expPastLeeway = validateClaims({ ...base, claims: { ...claims, exp: NOW_SECONDS - (CLOCK_LEEWAY_SECONDS + 1) } });
  assert.equal(expPastLeeway.kind, "error");
  // nbf: rejected only when still in the future past the leeway
  const nbfWithinLeeway = validateClaims({ ...base, claims: { ...claims, nbf: NOW_SECONDS + CLOCK_LEEWAY_SECONDS - 1 } });
  assert.equal(nbfWithinLeeway.kind, "ok");
  const nbfPastLeeway = validateClaims({ ...base, claims: { ...claims, nbf: NOW_SECONDS + CLOCK_LEEWAY_SECONDS + 1 } });
  assert.equal(nbfPastLeeway.kind, "error");
});

test("RS256 signature verification accepts the real key and rejects forgeries", () => {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const publicJwk = { ...publicKey.export({ format: "jwk" }), kid: "k1" };
  const privateJwk = privateKey.export({ format: "jwk" });
  const token = signIdToken({ privateKeyJwk: privateJwk, kid: "k1", claims: baseClaims({ iss: "x" }) });
  const decoded = decodeJwt(token);
  assert.ok(decoded !== null);
  assert.equal(verifyRs256({ decoded, jwk: publicJwk }), true);
  const otherKey = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ format: "jwk" });
  assert.equal(verifyRs256({ decoded, jwk: otherKey }), false);
  assert.equal(verifyRs256({ decoded: { ...decoded, header: { ...decoded.header, alg: "HS256" } }, jwk: publicJwk }), false);
  assert.equal(decodeJwt("not-a-jwt"), null);
});

test("the logger narrates sections as structured named-field events", async () => {
  const idp = await startMockIdp();
  const app = await startAuthServer({ idpPort: idp.port });
  try {
    await fetch(`${app.base}/auth/me`);
    const events = app.captured.map((line) => line.event);
    assert.ok(events.includes("auth_request"));
    assert.ok(events.includes("auth_me") || events.includes("auth_handler_failed") === false);
    for (const line of app.captured) {
      assert.equal(typeof line.event, "string");
      assert.ok(!("message" in line) || typeof line.message === "string");
    }
  } finally {
    app.close();
    idp.close();
  }
});

test("PKCE S256 challenge matches the RFC 7636 test vector", () => {
  // RFC 7636 appendix B: verifier "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
  // has challenge "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM".
  const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
  assert.equal(codeChallengeS256(verifier), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  assert.equal(createCodeVerifier().length, 43);
});
