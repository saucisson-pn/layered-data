import { createServer } from "node:http";
import type { Server } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createHash, generateKeyPairSync, sign as signBytes } from "node:crypto";
import type { KeyObject } from "node:crypto";
import type { JsonValue } from "../../server/models/json.ts";

// The in-process fake OIDC IdP for the auth harnesses (issue 18): a
// real RSA key pair generated per server, a discovery document, a
// JWKS endpoint, and a token endpoint issuing RS256 id_tokens with
// caller-chosen claims. No database, no network beyond loopback.

/** One fake IdP instance. */
export interface FakeIdp {
  readonly issuer: string;
  readonly port: number;
  readonly server: Server;
  /** Sets the nonce the next issued id_token carries (the login flow's nonce). */
  setNextNonce(nonce: string): void;
  /** Signs claims into a compact RS256 id_token with the current kid. */
  issueIdToken(claims: Record<string, JsonValue>): string;
  /** Rotates the signing key: new keypair, new kid, JWKS serves both. */
  rotateSigningKey(): void;
  /** Registers an opaque PAT as active for introspection, with its owner. */
  registerPat(token: string, subject: string): void;
  /** The public JWK of the signing key, for direct JWKS assertions. */
  readonly publicJwk: Record<string, string>;
  /** The client id/secret the token endpoint expects, for assertions. */
  readonly clientId: string;
  readonly clientSecret: string;
  /** Closes the fake IdP. */
  close(): Promise<void>;
}

/** Fields of startFakeIdp. */
export interface StartFakeIdpOptions {
  readonly clientId?: string;
  readonly clientSecret?: string;
}

/** Starts a fake IdP on an ephemeral loopback port. */
export function startFakeIdp(options: StartFakeIdpOptions = {}): Promise<FakeIdp> {
  const clientId = options.clientId ?? "test-web-client";
  const clientSecret = options.clientSecret ?? "test-web-secret";
  let keyCounter = 0;
  let currentKey: { readonly publicJwk: Record<string, string>; readonly privateKey: KeyObject };
  const retiredKeys: Record<string, string>[] = [];
  const activePats = new Map<string, string>();
  const rotateSigningKey = (): void => {
    if (currentKey !== undefined) {
      retiredKeys.push(currentKey.publicJwk);
    }
    keyCounter += 1;
    const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const publicJwk = publicKey.export({ format: "jwk" }) as Record<string, string>;
    publicJwk.kid = `test-key-${keyCounter}`;
    publicJwk.alg = "RS256";
    publicJwk.use = "sig";
    currentKey = { publicJwk, privateKey };
  };
  rotateSigningKey();

  let nextNonce: string | undefined;
  const base64url = (buffer: Buffer): string => buffer.toString("base64url");
  const issueIdToken = (claims: Record<string, JsonValue>): string => {
    const kid = currentKey.publicJwk.kid as string;
    const header = base64url(Buffer.from(JSON.stringify({ alg: "RS256", kid, typ: "JWT" })));
    const payload = base64url(Buffer.from(JSON.stringify(claims)));
    const signature = signBytes("RSA-SHA256", Buffer.from(`${header}.${payload}`), currentKey.privateKey);
    return `${header}.${payload}.${base64url(signature)}`;
  };

  return new Promise((resolve) => {
    const server = createServer((request: IncomingMessage, response: ServerResponse) => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      const send = (status: number, payload: unknown): void => {
        response.writeHead(status, { "content-type": "application/json" });
        response.end(JSON.stringify(payload));
      };
      if (url.pathname === "/.well-known/openid-configuration") {
        // The issuer is filled in after listen; serve via closure below.
        send(200, discoveryFor(`http://127.0.0.1:${(server.address() as { port: number }).port}`));
      } else if (url.pathname === "/oauth/v2/keys") {
        send(200, { keys: [currentKey.publicJwk, ...retiredKeys] });
      } else if (url.pathname === "/oauth/v2/introspect" && request.method === "POST") {
        let body = "";
        request.on("data", (chunk: Buffer) => {
          body += chunk.toString("utf8");
        });
        request.on("end", () => {
          const token = new URLSearchParams(body).get("token") ?? "";
          const subject = activePats.get(token);
          send(200, subject === undefined ? { active: false } : { active: true, sub: subject, token_type: "Bearer" });
        });
      } else if (url.pathname === "/oauth/v2/token" && request.method === "POST") {
        let body = "";
        request.on("data", (chunk: Buffer) => {
          body += chunk.toString("utf8");
        });
        request.on("end", () => {
          const params = new URLSearchParams(body);
          const expected = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
          if (request.headers.authorization !== `Basic ${expected}`) {
            send(401, { error: "invalid_client" });
            return;
          }
          if (params.get("grant_type") !== "authorization_code" || params.get("code_verifier") === null) {
            send(400, { error: "invalid_grant" });
            return;
          }
          // The fake IdP echoes a fixed subject; the nonce comes from the
          // login through the pending map in the real flow, so the harness
          // drives the callback with the nonce it chose.
          const nonce = nextNonce ?? "harness-nonce";
          nextNonce = undefined;
          const idToken = issueIdToken({
            iss: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
            aud: clientId,
            sub: "user-42",
            name: "Test User",
            email: "user-42@example.fr",
            nonce,
            iat: Math.floor(Date.now() / 1000),
            nbf: Math.floor(Date.now() / 1000) - 5,
            exp: Math.floor(Date.now() / 1000) + 3600,
          });
          send(200, { access_token: "fake-access-token", id_token: idToken, token_type: "Bearer", expires_in: 3600 });
        });
      } else {
        send(404, { error: "not_found" });
      }
    });
    server.listen(0, "127.0.0.1", () => {
      const port = (server.address() as { port: number }).port;
      resolve({
        issuer: `http://127.0.0.1:${port}`,
        port,
        server,
        setNextNonce: (nonce: string) => {
          nextNonce = nonce;
        },
        issueIdToken,
        rotateSigningKey,
        registerPat: (token: string, subject: string) => {
          activePats.set(token, subject);
        },
        publicJwk: currentKey.publicJwk,
        clientId,
        clientSecret,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

/** Builds the discovery document for a base issuer URL. */
function discoveryFor(issuer: string): unknown {
  return {
    issuer,
    authorization_endpoint: `${issuer}/oauth/v2/authorize`,
    token_endpoint: `${issuer}/oauth/v2/token`,
    introspection_endpoint: `${issuer}/oauth/v2/introspect`,
    userinfo_endpoint: `${issuer}/oidc/v1/userinfo`,
    end_session_endpoint: `${issuer}/oidc/v1/end_session`,
    jwks_uri: `${issuer}/oauth/v2/keys`,
  };
}

/** Computes the PKCE S256 challenge of a verifier, for assertions. */
export function pkceChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}
