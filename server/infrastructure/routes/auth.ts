import type { IncomingMessage, ServerResponse } from "node:http";
import { SESSION_COOKIE_NAME, sessionId } from "../../models/auth.ts";
import { HttpError } from "../../models/errors.ts";
import type { AuthConfig } from "../../models/settings.ts";
import { HTTP_STATUS_FOUND, HTTP_STATUS_OK, HTTP_STATUS_UNAUTHORIZED, sendJson } from "../http.ts";
import { logEvent } from "../logger.ts";
import type { RouteHandler } from "../router.ts";
import type { JwksClient } from "../auth/jwks.ts";
import { identityFromClaims, verifyRs256Jwt } from "../auth/jwt.ts";
import { createOpaqueValue, createPkcePair } from "../auth/oidc.ts";
import type { OidcClient } from "../auth/oidc.ts";
import type { SessionStore } from "../auth/sessions.ts";
import { ensureAccount } from "../../services/users.ts";

// The /auth/* routes of issue 18: login redirects to the IdP with
// code + PKCE S256 + state + nonce; the callback exchanges the code,
// verifies the id_token (signature + claims, nonce checked) and sets
// the httpOnly sid cookie; /auth/me reports the current identity;
// /auth/logout destroys the session locally and redirects to the
// RP-initiated logout with id_token_hint. Tokens stay server-side.
// Since issue 28 (ADR-0105 draft) /auth/me is also the profile door
// where an authenticated subject's account record is created on
// demand on first contact, append-only.

/** The pending login state kept between login and callback (state -> pkce verifier + nonce). */
export interface PendingLogin {
  readonly state: string;
  readonly nonce: string;
  readonly codeVerifier: string;
  readonly createdAt: number;
}

/** Fields of createAuthRoutes. */
export interface CreateAuthRoutesOptions {
  readonly config: AuthConfig;
  /** Required when auth is enabled; unused when AUTH_DISABLED=1. */
  readonly jwks?: JwksClient | undefined;
  readonly oidc?: OidcClient | undefined;
  readonly sessions: SessionStore;
  readonly now?: () => number;
}

/** How long a pending login state is valid, in seconds. */
export const PENDING_LOGIN_TTL_SECONDS = 600;
/** Upper bound of the pending-login map: /auth/login is unauthenticated,
 * so the map is capped and the oldest entry is evicted (FIFO). */
export const MAX_PENDING_LOGINS = 1000;

/** The public base URL of a request: AUTH_PUBLIC_BASE_URL or derived from the proxy headers. */
export function publicBaseUrl(options: { readonly config: AuthConfig; readonly request: IncomingMessage }): string {
  const { config, request } = options;
  if (config.publicBaseUrl !== undefined) {
    return config.publicBaseUrl.replace(/\/$/, "");
  }
  const protoHeader = request.headers["x-forwarded-proto"];
  const hostHeader = request.headers["x-forwarded-host"] ?? request.headers.host;
  const proto = typeof protoHeader === "string" ? protoHeader : "https";
  const host = typeof hostHeader === "string" ? hostHeader : "localhost";
  return `${proto}://${host}`;
}

/** Builds the Set-Cookie value of the sid cookie. */
export function sidCookie(options: { readonly sid: string; readonly config: AuthConfig; readonly maxAgeSeconds: number }): string {
  const { sid, config, maxAgeSeconds } = options;
  const parts = [`${SESSION_COOKIE_NAME}=${sid}`, "Path=/", "HttpOnly", "SameSite=Lax", `Max-Age=${maxAgeSeconds}`];
  if (config.cookieSecure) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

/** Sends a 302 redirect. */
function redirect(options: { readonly response: ServerResponse; readonly location: string }): void {
  options.response.writeHead(HTTP_STATUS_FOUND, { location: options.location });
  options.response.end();
}

/** Throws the 401 of the auth routes. */
function unauthorized(message: string): never {
  throw new HttpError({ status: HTTP_STATUS_UNAUTHORIZED, code: "unauthorized", message });
}

/** Creates the /auth/* route handlers. */
export function createAuthRoutes(options: CreateAuthRoutesOptions): {
  readonly login: RouteHandler;
  readonly callback: RouteHandler;
  readonly me: RouteHandler;
  readonly logout: RouteHandler;
} {
  const { config, jwks, oidc, sessions } = options;
  const now = options.now ?? (() => Math.floor(Date.now() / 1000));
  // The pending-login map (in-memory; logins are single-flight per
  // process). Bounded: /auth/login is unauthenticated, so a flood of
  // logins evicts the oldest pending state instead of growing forever.
  const pending = new Map<string, PendingLogin>();
  const rememberPending = (entry: PendingLogin): void => {
    if (pending.size >= MAX_PENDING_LOGINS) {
      const oldest = pending.keys().next();
      if (!oldest.done) {
        pending.delete(oldest.value);
      }
    }
    pending.set(entry.state, entry);
  };

  const login: RouteHandler = async ({ request, response }) => {
    if (config.disabled || oidc === undefined || config.issuer === undefined || config.clientId === undefined) {
      throw new HttpError({ status: 400, code: "invalid-json", message: "auth is disabled (AUTH_DISABLED=1)" });
    }
    const issuer = config.issuer;
    const clientId = config.clientId;
    const base = publicBaseUrl({ config, request });
    const pkce = createPkcePair();
    const state = createOpaqueValue();
    const nonce = createOpaqueValue();
    rememberPending({ state, nonce, codeVerifier: pkce.verifier, createdAt: now() });
    const url = await oidc.authorizeUrl({
      redirectUri: `${base}/auth/callback`,
      state,
      nonce,
      pkceChallenge: pkce.challenge,
      scope: `openid profile email audience:${clientId}`,
    });
    logEvent({ level: "DEBUG", event: "auth.login.redirect", fields: { issuer } });
    redirect({ response, location: url });
  };

  const callback: RouteHandler = async ({ request, response }) => {
    if (config.disabled || jwks === undefined || oidc === undefined || config.issuer === undefined) {
      unauthorized("auth is disabled (AUTH_DISABLED=1)");
    }
    const issuer = config.issuer;
    const base = publicBaseUrl({ config, request });
    const query = new URL(request.url ?? "/", base).searchParams;
    const code = query.get("code");
    const state = query.get("state");
    if (code === null || state === null) {
      unauthorized("missing code or state on the callback");
    }
    const pendingLogin = pending.get(state);
    if (pendingLogin === undefined || now() - pendingLogin.createdAt > PENDING_LOGIN_TTL_SECONDS) {
      unauthorized("unknown or expired login state");
    }
    pending.delete(state);
    const tokens = await oidc.exchangeCode({ code, redirectUri: `${base}/auth/callback`, codeVerifier: pendingLogin.codeVerifier });
    const claims = await verifyRs256Jwt({
      token: tokens.idToken,
      jwks,
      issuer,
      audiences: config.allowedAudiences,
      now: now(),
    });
    if (claims.nonce !== pendingLogin.nonce) {
      unauthorized("id_token nonce does not match the login nonce");
    }
    const identity = identityFromClaims({ claims, via: "session" });
    const sid = await sessions.create({ identity, idToken: tokens.idToken });
    logEvent({ level: "INFO", event: "auth.session.created", fields: { subject: identity.subject } });
    response.writeHead(HTTP_STATUS_FOUND, {
      location: "/",
      "set-cookie": sidCookie({ sid, config, maxAgeSeconds: config.sessionTtlSeconds }),
    });
    response.end();
  };

  const me: RouteHandler = async ({ response, auth, context }) => {
    if (auth === undefined) {
      sendJson({
        response,
        status: HTTP_STATUS_UNAUTHORIZED,
        payload: { error: { code: "unauthorized", message: "not signed in" } },
      });
      return;
    }
    const identity = auth.identity;
    // The profile door (issue 28, ADR-0105 draft): the account record
    // is created on demand on first authenticated contact and never
    // overwritten afterwards; the answer reports the account.
    const account = await ensureAccount({
      store: context.store,
      subject: identity.subject,
      displayName: identity.name,
      now: new Date().toISOString(),
    });
    sendJson({
      response,
      status: HTTP_STATUS_OK,
      payload: {
        subject: account.subject,
        name: account.displayName,
        email: identity.email ?? null,
        via: identity.via,
        role: account.role,
      },
    });
  };

  const logout: RouteHandler = async ({ request, response, auth }) => {
    const base = publicBaseUrl({ config, request });
    let idTokenHint: string | undefined;
    const cookieHeader = request.headers.cookie ?? "";
    const sidPair = cookieHeader
      .split(";")
      .map((pair) => pair.trim())
      .find((pair) => pair.startsWith(`${SESSION_COOKIE_NAME}=`));
    if (sidPair !== undefined) {
      const sid = sessionId(sidPair.slice(`${SESSION_COOKIE_NAME}=`.length));
      const session = await sessions.get(sid);
      if (session !== undefined) {
        idTokenHint = session.idToken;
        await sessions.destroy(sid);
      }
    }
    logEvent({ level: "INFO", event: "auth.session.destroyed", fields: { subject: auth?.identity.subject } });
    const clearCookie = `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${config.cookieSecure ? "; Secure" : ""}`;
    if (idTokenHint !== undefined && oidc !== undefined) {
      const endSession = await oidc.endSessionUrl({ idTokenHint, postLogoutRedirectUri: base });
      response.writeHead(HTTP_STATUS_FOUND, { location: endSession, "set-cookie": clearCookie });
    } else {
      response.writeHead(HTTP_STATUS_FOUND, { location: "/", "set-cookie": clearCookie });
    }
    response.end();
  };

  return { login, callback, me, logout };
}
