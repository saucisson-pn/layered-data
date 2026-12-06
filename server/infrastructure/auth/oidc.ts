import { createHash, randomBytes } from "node:crypto";
import { InvalidAuthTokenError } from "../../models/errors.ts";
import type { JsonValue } from "../../models/json.ts";
import { isJsonValue } from "../../models/json.ts";
import type { JwksClient } from "./jwks.ts";

// The OIDC client (issue 18/19): builds the authorization URL (code +
// PKCE S256 + state + nonce), exchanges the code at the token
// endpoint, introspects opaque PATs at the introspection endpoint,
// and builds the RP-initiated logout URL. All endpoint URLs come from
// the discovery document - none is hardcoded. Client authentication is
// HTTP basic with the client id/secret.

/** A PKCE pair: the verifier stays server-side, the challenge goes to the IdP. */
export interface PkcePair {
  readonly verifier: string;
  readonly challenge: string;
}

/** Creates a PKCE S256 pair: 32 random bytes, base64url-encoded. */
export function createPkcePair(): PkcePair {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

/** Creates a random state or nonce value. */
export function createOpaqueValue(): string {
  return randomBytes(24).toString("base64url");
}

/** Fields of createOidcClient. */
export interface CreateOidcClientOptions {
  readonly jwks: JwksClient;
  readonly clientId: string;
  readonly clientSecret: string;
  /** The API client credentials, for PAT introspection (issue 19). */
  readonly apiClientId: string;
  readonly apiClientSecret: string;
  readonly fetchFn?: typeof fetch;
}

/** The OIDC client over a discovered IdP. */
export interface OidcClient {
  /** Builds the authorization URL for the login redirect. */
  authorizeUrl(options: AuthorizeUrlOptions): Promise<string>;
  /** Exchanges an authorization code for the token set. */
  exchangeCode(options: ExchangeCodeOptions): Promise<TokenSet>;
  /** Introspects an opaque token; returns its activity and subject. */
  introspect(options: IntrospectOptions): Promise<IntrospectionResult>;
  /** Builds the RP-initiated logout URL. */
  endSessionUrl(options: EndSessionUrlOptions): Promise<string>;
}

/** Fields of authorizeUrl. */
export interface AuthorizeUrlOptions {
  readonly redirectUri: string;
  readonly state: string;
  readonly nonce: string;
  readonly pkceChallenge: string;
  readonly scope: string;
}

/** Fields of exchangeCode. */
export interface ExchangeCodeOptions {
  readonly code: string;
  readonly redirectUri: string;
  readonly codeVerifier: string;
}

/** Fields of introspect. */
export interface IntrospectOptions {
  readonly token: string;
}

/** The introspection answer: activity plus the token owner subject. */
export interface IntrospectionResult {
  readonly active: boolean;
  readonly subject: string | undefined;
}

/** Fields of endSessionUrl. */
export interface EndSessionUrlOptions {
  readonly idTokenHint: string;
  readonly postLogoutRedirectUri: string;
}

/** The token set returned by the token endpoint. */
export interface TokenSet {
  readonly accessToken: string;
  readonly idToken: string;
  readonly refreshToken: string | undefined;
}

/** Posts a form and parses the JSON answer, failing loudly. */
async function postForm(options: {
  readonly url: string;
  readonly body: URLSearchParams;
  readonly basicAuth: string;
  readonly fetchFn: typeof fetch;
  readonly what: string;
}): Promise<Record<string, JsonValue>> {
  const { url, body, basicAuth, fetchFn, what } = options;
  const response = await fetchFn(url, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      authorization: `Basic ${basicAuth}`,
    },
    body: body.toString(),
  });
  const payload: unknown = await response.json().catch(() => undefined);
  if (!response.ok || !isJsonValue(payload) || typeof payload !== "object" || payload === null) {
    throw new InvalidAuthTokenError({ violation: `${what} answered ${response.status}` });
  }
  return payload as Record<string, JsonValue>;
}

/** Creates the OIDC client. */
export function createOidcClient(options: CreateOidcClientOptions): OidcClient {
  const { jwks, clientId, clientSecret, apiClientId, apiClientSecret, fetchFn = fetch } = options;
  const webBasic = Buffer.from(`${clientId}:${clientSecret}`, "utf8").toString("base64");
  const apiBasic = Buffer.from(`${apiClientId}:${apiClientSecret}`, "utf8").toString("base64");

  return {
    async authorizeUrl(callOptions) {
      const meta = await jwks.metadata();
      const url = new URL(meta.authorizationEndpoint);
      url.searchParams.set("response_type", "code");
      url.searchParams.set("client_id", clientId);
      url.searchParams.set("redirect_uri", callOptions.redirectUri);
      url.searchParams.set("scope", callOptions.scope);
      url.searchParams.set("state", callOptions.state);
      url.searchParams.set("nonce", callOptions.nonce);
      url.searchParams.set("code_challenge", callOptions.pkceChallenge);
      url.searchParams.set("code_challenge_method", "S256");
      return url.toString();
    },

    async exchangeCode(callOptions) {
      const meta = await jwks.metadata();
      const body = new URLSearchParams({
        grant_type: "authorization_code",
        code: callOptions.code,
        redirect_uri: callOptions.redirectUri,
        code_verifier: callOptions.codeVerifier,
      });
      const payload = await postForm({ url: meta.tokenEndpoint, body, basicAuth: webBasic, fetchFn, what: "token exchange" });
      const idToken = payload.id_token;
      const accessToken = payload.access_token;
      if (typeof idToken !== "string" || typeof accessToken !== "string") {
        throw new InvalidAuthTokenError({ violation: "token exchange answered no id_token/access_token" });
      }
      const refreshToken = payload.refresh_token;
      return { accessToken, idToken, refreshToken: typeof refreshToken === "string" ? refreshToken : undefined };
    },

    async introspect(callOptions) {
      const meta = await jwks.metadata();
      const body = new URLSearchParams({ token: callOptions.token });
      const payload = await postForm({
        url: meta.introspectionEndpoint,
        body,
        basicAuth: apiBasic,
        fetchFn,
        what: "introspection",
      });
      return {
        active: payload.active === true,
        subject: typeof payload.sub === "string" ? payload.sub : undefined,
      };
    },

    async endSessionUrl(callOptions) {
      const meta = await jwks.metadata();
      const url = new URL(meta.endSessionEndpoint);
      url.searchParams.set("id_token_hint", callOptions.idTokenHint);
      url.searchParams.set("post_logout_redirect_uri", callOptions.postLogoutRedirectUri);
      return url.toString();
    },
  };
}
