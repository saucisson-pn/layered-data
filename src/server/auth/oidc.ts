// OIDC client operations for issue 18: Authorization Code + PKCE S256
// authorize URL, code exchange at the token endpoint, and the
// RP-initiated logout URL. Tokens stay server-side.

import type { ClientIdentifier, ClientSecret } from "./settings.ts";
import type { FetchLike } from "./jwks.ts";
import { defaultFetch } from "./jwks.ts";

export const OPENID_SCOPE = "openid profile email";

export type AuthorizationRequest = {
  readonly authorizationEndpoint: string;
  readonly clientId: ClientIdentifier;
  readonly redirectUri: string;
  readonly state: string;
  readonly nonce: string;
  readonly codeChallenge: string;
};

/** Build the IdP authorization URL for the Authorization Code flow. */
export function buildAuthorizationUrl(request: AuthorizationRequest): string {
  const query = new URLSearchParams({
    response_type: "code",
    client_id: request.clientId,
    redirect_uri: request.redirectUri,
    scope: OPENID_SCOPE,
    state: request.state,
    nonce: request.nonce,
    code_challenge: request.codeChallenge,
    code_challenge_method: "S256",
  });
  return `${request.authorizationEndpoint}?${query.toString()}`;
}

export type TokenExchange =
  | { kind: "ok"; idToken: string }
  | { kind: "error"; reason: "token-exchange" };

/** Exchange an authorization code for tokens; only the id_token is kept. */
export async function exchangeCode(options: {
  tokenEndpoint: string;
  clientId: ClientIdentifier;
  clientSecret: ClientSecret;
  redirectUri: string;
  code: string;
  codeVerifier: string;
  fetchImpl?: FetchLike;
}): Promise<TokenExchange> {
  const fetchImpl = options.fetchImpl ?? defaultFetch;
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code: options.code,
    redirect_uri: options.redirectUri,
    client_id: options.clientId,
    client_secret: options.clientSecret,
    code_verifier: options.codeVerifier,
  });
  const response = await fetchImpl(options.tokenEndpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: body.toString(),
  });
  if (!response.ok) return { kind: "error", reason: "token-exchange" };
  const payload = (await response.json()) as Record<string, unknown>;
  if (typeof payload.id_token !== "string") return { kind: "error", reason: "token-exchange" };
  return { kind: "ok", idToken: payload.id_token };
}

/** Build the RP-initiated logout URL carrying the id_token hint. */
export function buildEndSessionUrl(options: {
  endSessionEndpoint: string;
  idTokenHint: string;
  postLogoutRedirectUri: string;
}): string {
  const query = new URLSearchParams({
    id_token_hint: options.idTokenHint,
    post_logout_redirect_uri: options.postLogoutRedirectUri,
  });
  return `${options.endSessionEndpoint}?${query.toString()}`;
}
