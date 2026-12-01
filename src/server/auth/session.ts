// Server-side session store and sid cookie handling for issue 18.
// Tokens live only inside the session record, never in the page.

import { SESSION_COOKIE_NAME, SESSION_TTL_SECONDS } from "./settings.ts";
import { defaultRandomBytes } from "./pkce.ts";
import type { RandomBytes } from "./pkce.ts";
import type { IdTokenClaims } from "./jwt.ts";

export type Session = {
  readonly sid: string;
  readonly subject: string;
  readonly claims: IdTokenClaims;
  readonly idToken: string;
  readonly expiresAtSeconds: number;
};

export type SessionStore = {
  create(options: { claims: IdTokenClaims; idToken: string }): Session;
  get(sid: string): Session | undefined;
  destroy(sid: string): void;
};

/** In-memory session store; expiry is enforced on read. */
export function createSessionStore(options?: {
  nowSeconds?: () => number;
  ttlSeconds?: number;
  randomBytes?: RandomBytes;
}): SessionStore {
  const nowSeconds = options?.nowSeconds ?? (() => Math.floor(Date.now() / 1000));
  const ttlSeconds = options?.ttlSeconds ?? SESSION_TTL_SECONDS;
  const random = options?.randomBytes ?? defaultRandomBytes;
  const sessions = new Map<string, Session>();
  return {
    create: ({ claims, idToken }) => {
      const session: Session = {
        sid: random(32).toString("base64url"),
        subject: claims.sub,
        claims,
        idToken,
        expiresAtSeconds: nowSeconds() + ttlSeconds,
      };
      sessions.set(session.sid, session);
      return session;
    },
    get: (sid) => {
      const session = sessions.get(sid);
      if (session === undefined) return undefined;
      if (session.expiresAtSeconds <= nowSeconds()) {
        sessions.delete(sid);
        return undefined;
      }
      return session;
    },
    destroy: (sid) => {
      sessions.delete(sid);
    },
  };
}

/** Serialize the sid Set-Cookie header value. */
export function serializeSessionCookie(options: {
  value: string;
  secure: boolean;
  maxAgeSeconds?: number;
}): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${options.value}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${options.maxAgeSeconds ?? SESSION_TTL_SECONDS}`,
  ];
  if (options.secure) parts.push("Secure");
  return parts.join("; ");
}

/** Serialize the expired sid cookie that destroys the session client-side. */
export function serializeExpiredSessionCookie(options: { secure: boolean }): string {
  const parts = [`${SESSION_COOKIE_NAME}=`, "Path=/", "HttpOnly", "SameSite=Lax", "Max-Age=0"];
  if (options.secure) parts.push("Secure");
  return parts.join("; ");
}

/** Parse a Cookie header into a name/value record. */
export function parseCookies(header: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (header === undefined) return cookies;
  for (const pair of header.split(";")) {
    const separator = pair.indexOf("=");
    if (separator < 1) continue;
    cookies[pair.slice(0, separator).trim()] = pair.slice(separator + 1).trim();
  }
  return cookies;
}
