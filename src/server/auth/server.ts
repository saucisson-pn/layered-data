// The /auth endpoints of issue 18 on a dependency-free node:http server:
// /auth/login (Authorization Code + PKCE S256 + state + nonce),
// /auth/callback (code exchange, id_token verification, Set-Cookie sid),
// /auth/me, /auth/logout (local destruction + RP-initiated logout).
// Tokens stay server-side: responses carry redirects and profiles only.

import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import {
  CLOCK_LEEWAY_SECONDS,
  SESSION_COOKIE_NAME,
  callbackUrl,
  postLoginUrl,
  postLogoutUrl,
} from "./settings.ts";
import type { AuthSettings } from "./settings.ts";
import { createLogger } from "./logger.ts";
import type { Logger } from "./logger.ts";
import { decodeJwt, validateClaims, verifyRs256 } from "./jwt.ts";
import { createJwksClient, defaultFetch, discoverIssuer } from "./jwks.ts";
import type { DiscoveryDocument, FetchLike } from "./jwks.ts";
import {
  buildAuthorizationUrl,
  buildEndSessionUrl,
  exchangeCode,
} from "./oidc.ts";
import { codeChallengeS256, createCodeVerifier, createNonce, createState } from "./pkce.ts";
import {
  createSessionStore,
  parseCookies,
  serializeExpiredSessionCookie,
  serializeSessionCookie,
} from "./session.ts";
import type { SessionStore } from "./session.ts";

type PendingLogin = {
  readonly nonce: string;
  readonly codeVerifier: string;
  readonly expiresAtSeconds: number;
};

const PENDING_LOGIN_TTL_SECONDS = 600;

type ErrorPayload = { error: { code: string; message: string } };

function sendJson(response: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  response.end(body);
}

function sendError(response: ServerResponse, status: number, code: string, message: string): void {
  const payload: ErrorPayload = { error: { code, message } };
  sendJson(response, status, payload);
}

function sendRedirect(response: ServerResponse, location: string, headers: Record<string, string> = {}): void {
  response.writeHead(302, { location, ...headers });
  response.end();
}

export type AuthServer = Server & { readonly sessions: SessionStore };

/** Build the auth HTTP server; call listen() to serve. */
export function createAuthServer(options: {
  settings: AuthSettings;
  logger?: Logger;
  fetchImpl?: FetchLike;
  nowSeconds?: () => number;
}): AuthServer {
  const { settings } = options;
  const logger = options.logger ?? createLogger({ level: "WARNING", format: "console" });
  const fetchImpl = options.fetchImpl ?? defaultFetch;
  const nowSeconds = options.nowSeconds ?? (() => Math.floor(Date.now() / 1000));
  const sessions = createSessionStore({ nowSeconds });
  const pendingLogins = new Map<string, PendingLogin>();
  let discoveryPromise: Promise<DiscoveryDocument> | undefined;
  const discovery = (): Promise<DiscoveryDocument> => {
    discoveryPromise ??= discoverIssuer({ issuer: settings.issuer, fetchImpl });
    return discoveryPromise;
  };
  let jwksClient: ReturnType<typeof createJwksClient> | undefined;

  const handleLogin = async (response: ServerResponse): Promise<void> => {
    // ---- phase ---- build the PKCE S256 authorization request
    const state = createState();
    const nonce = createNonce();
    const codeVerifier = createCodeVerifier();
    pendingLogins.set(state, {
      nonce,
      codeVerifier,
      expiresAtSeconds: nowSeconds() + PENDING_LOGIN_TTL_SECONDS,
    });
    const document = await discovery();
    const location = buildAuthorizationUrl({
      authorizationEndpoint: document.authorizationEndpoint,
      clientId: settings.clientId,
      redirectUri: callbackUrl(settings),
      state,
      nonce,
      codeChallenge: codeChallengeS256(codeVerifier),
    });
    logger.debug("auth_login_redirect", { route: "/auth/login", status: 302 });
    sendRedirect(response, location);
  };

  const handleCallback = async (request: IncomingMessage, response: ServerResponse, query: URLSearchParams): Promise<void> => {
    // ---- phase ---- validate the callback parameters and the pending state
    const code = query.get("code");
    const state = query.get("state");
    if (code === null || state === null) {
      sendError(response, 400, "invalid_request", "missing code or state parameter");
      return;
    }
    const pending = pendingLogins.get(state);
    pendingLogins.delete(state);
    if (pending === undefined || pending.expiresAtSeconds <= nowSeconds()) {
      sendError(response, 400, "invalid_state", "unknown or expired state parameter");
      return;
    }
    // ---- phase ---- exchange the code and verify the id_token locally
    const document = await discovery();
    const exchange = await exchangeCode({
      tokenEndpoint: document.tokenEndpoint,
      clientId: settings.clientId,
      clientSecret: settings.clientSecret,
      redirectUri: callbackUrl(settings),
      code,
      codeVerifier: pending.codeVerifier,
      fetchImpl,
    });
    if (exchange.kind === "error") {
      logger.warning("auth_callback_token_exchange_failed", { route: "/auth/callback", status: 401 });
      sendError(response, 401, "token_exchange_failed", "the IdP refused the code exchange");
      return;
    }
    const decoded = decodeJwt(exchange.idToken);
    if (decoded === null || decoded.header.kid === undefined) {
      sendError(response, 401, "invalid_token", "malformed id_token");
      return;
    }
    jwksClient ??= createJwksClient({ jwksUri: document.jwksUri, fetchImpl });
    const jwk = await jwksClient.getSigningKey(decoded.header.kid);
    if (jwk === null || !verifyRs256({ decoded, jwk })) {
      sendError(response, 401, "invalid_token", "id_token signature check failed");
      return;
    }
    const validation = validateClaims({
      claims: decoded.claims,
      issuer: settings.issuer,
      audience: settings.clientId,
      nowSeconds: nowSeconds(),
      leewaySeconds: CLOCK_LEEWAY_SECONDS,
      expectedNonce: pending.nonce,
    });
    if (validation.kind === "error") {
      logger.warning("auth_callback_claims_rejected", { route: "/auth/callback", reason: validation.reason });
      sendError(response, 401, "invalid_token", `id_token claim check failed: ${validation.reason}`);
      return;
    }
    // ---- phase ---- open the server-side session and set the sid cookie
    const session = sessions.create({ claims: validation.claims, idToken: exchange.idToken });
    logger.info("auth_session_created", { route: "/auth/callback", subject: session.subject });
    sendRedirect(response, postLoginUrl(settings), {
      "set-cookie": serializeSessionCookie({ value: session.sid, secure: settings.secureCookies }),
    });
  };

  const handleMe = (request: IncomingMessage, response: ServerResponse): void => {
    const sid = parseCookies(request.headers.cookie)[SESSION_COOKIE_NAME];
    const session = sid === undefined ? undefined : sessions.get(sid);
    if (session === undefined) {
      sendError(response, 401, "unauthorized", "missing or expired session");
      return;
    }
    const user: Record<string, string> = { sub: session.subject };
    if (typeof session.claims.name === "string") user.name = session.claims.name;
    if (typeof session.claims.email === "string") user.email = session.claims.email;
    logger.debug("auth_me", { route: "/auth/me", status: 200, subject: session.subject });
    sendJson(response, 200, { user });
  };

  const handleLogout = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    // ---- phase ---- destroy the local session, then RP-initiated logout
    const sid = parseCookies(request.headers.cookie)[SESSION_COOKIE_NAME];
    const session = sid === undefined ? undefined : sessions.get(sid);
    const expiredCookie = serializeExpiredSessionCookie({ secure: settings.secureCookies });
    if (session === undefined) {
      sendRedirect(response, postLogoutUrl(settings), { "set-cookie": expiredCookie });
      return;
    }
    sessions.destroy(session.sid);
    logger.info("auth_session_destroyed", { route: "/auth/logout", subject: session.subject });
    const document = await discovery();
    const location = document.endSessionEndpoint === undefined
      ? postLogoutUrl(settings)
      : buildEndSessionUrl({
          endSessionEndpoint: document.endSessionEndpoint,
          idTokenHint: session.idToken,
          postLogoutRedirectUri: postLogoutUrl(settings),
        });
    sendRedirect(response, location, { "set-cookie": expiredCookie });
  };

  const server = createServer((request, response) => {
    void (async (): Promise<void> => {
      const url = new URL(request.url ?? "/", settings.baseUrl);
      logger.debug("auth_request", { route: url.pathname, method: request.method ?? "GET" });
      try {
        if (url.pathname === "/auth/login") await handleLogin(response);
        else if (url.pathname === "/auth/callback") await handleCallback(request, response, url.searchParams);
        else if (url.pathname === "/auth/me") handleMe(request, response);
        else if (url.pathname === "/auth/logout") await handleLogout(request, response);
        else sendError(response, 404, "not_found", "unknown route");
      } catch (error) {
        logger.error("auth_handler_failed", { route: url.pathname, message: error instanceof Error ? error.message : "unknown" });
        sendError(response, 500, "internal", "unexpected server error");
      }
    })();
  }) as AuthServer;
  server.sessions = sessions;
  return server;
}
