import type { IncomingMessage } from "node:http";
import { HttpError, InvalidAuthTokenError } from "../../models/errors.ts";
import { SESSION_COOKIE_NAME, sessionId } from "../../models/auth.ts";
import type { AuthIdentity } from "../../models/auth.ts";
import type { AuthConfig } from "../../models/settings.ts";
import { HTTP_STATUS_UNAUTHORIZED } from "../http.ts";
import { logEvent } from "../logger.ts";
import type { JwksClient } from "./jwks.ts";
import { identityFromClaims, verifyRs256Jwt } from "./jwt.ts";
import type { OidcClient } from "./oidc.ts";
import type { SessionStore } from "./sessions.ts";

// The credential middleware of issue 19: /api/* accepts exactly three
// credentials - the sid session cookie, a Bearer JWT verified locally
// against the JWKS, and a Bearer personal access token validated by
// introspection. No static access token exists. When AUTH_DISABLED=1
// (local development only, refused in production by loadConfig) every
// request gets the development identity.

/** The identity attached to an authenticated request. */
export interface RequestAuth {
  readonly identity: AuthIdentity;
}

/** Fields of createCredentialChecker. */
export interface CreateCredentialCheckerOptions {
  readonly config: AuthConfig;
  /** Required when auth is enabled; unused (and never called) when AUTH_DISABLED=1. */
  readonly jwks?: JwksClient | undefined;
  readonly oidc?: OidcClient | undefined;
  readonly sessions: SessionStore;
  readonly now?: () => number;
}

/** Checks one request's credentials. */
export interface CredentialChecker {
  /**
   * Resolves the request identity, throwing a 401 HttpError when no
   * acceptable credential is present. With AUTH_DISABLED=1 the
   * development identity is returned unconditionally.
   */
  check(request: IncomingMessage): Promise<RequestAuth>;
}

/** The identity used when AUTH_DISABLED=1 in local development. */
export const DEV_IDENTITY: AuthIdentity = { subject: "dev-local", name: "Local developer", email: undefined, via: "session" };

/** Parses the Cookie header into a name/value map. */
function parseCookies(request: IncomingMessage): Map<string, string> {
  const header = request.headers.cookie;
  const cookies = new Map<string, string>();
  if (header === undefined) {
    return cookies;
  }
  for (const pair of header.split(";")) {
    const separator = pair.indexOf("=");
    if (separator === -1) {
      continue;
    }
    cookies.set(pair.slice(0, separator).trim(), pair.slice(separator + 1).trim());
  }
  return cookies;
}

/** Extracts the Bearer token of the Authorization header, if any. */
function bearerToken(request: IncomingMessage): string | undefined {
  const header = request.headers.authorization;
  if (header === undefined) {
    return undefined;
  }
  const match = /^Bearer (.+)$/.exec(header);
  return match?.[1];
}

/** Creates the credential checker. */
export function createCredentialChecker(options: CreateCredentialCheckerOptions): CredentialChecker {
  const { config, sessions } = options;
  const now = options.now ?? (() => Math.floor(Date.now() / 1000));
  return {
    async check(request) {
      if (config.disabled) {
        return { identity: DEV_IDENTITY };
      }
      const jwks = options.jwks;
      const oidc = options.oidc;
      if (jwks === undefined || oidc === undefined || config.issuer === undefined) {
        throw new Error("credential checker built without the IdP clients while auth is enabled");
      }
      const issuer = config.issuer;
      // 1. The sid session cookie.
      const sidCookie = parseCookies(request).get(SESSION_COOKIE_NAME);
      if (sidCookie !== undefined && sidCookie !== "") {
        const session = await sessions.get(sessionId(sidCookie));
        if (session !== undefined) {
          logEvent({ level: "DEBUG", event: "auth.session.accepted", fields: { subject: session.identity.subject } });
          return { identity: session.identity };
        }
      }
      // 2/3. The Bearer credential: a JWT (three segments, verified
      // locally) or an opaque PAT (introspected).
      const bearer = bearerToken(request);
      if (bearer !== undefined) {
        if (bearer.split(".").length === 3) {
          try {
            const claims = await verifyRs256Jwt({
              token: bearer,
              jwks,
              issuer,
              audiences: config.allowedAudiences,
              now: now(),
            });
            logEvent({ level: "DEBUG", event: "auth.jwt.accepted", fields: { subject: claims.sub } });
            return { identity: identityFromClaims({ claims, via: "jwt" }) };
          } catch (error) {
            if (error instanceof InvalidAuthTokenError) {
              throw new HttpError({
                status: HTTP_STATUS_UNAUTHORIZED,
                code: "unauthorized",
                message: `invalid bearer JWT: ${error.violation}`,
                cause: error,
              });
            }
            throw error;
          }
        }
        const introspection = await oidc.introspect({ token: bearer });
        if (introspection.active) {
          // The identity binds to the introspected token owner, not to
          // the API client: the subject comes from the IdP answer.
          const subject = introspection.subject ?? "pat-without-subject";
          logEvent({ level: "DEBUG", event: "auth.pat.accepted", fields: { subject } });
          return { identity: { subject, name: undefined, email: undefined, via: "pat" } };
        }
        throw new HttpError({ status: HTTP_STATUS_UNAUTHORIZED, code: "unauthorized", message: "the bearer token is not active" });
      }
      throw new HttpError({ status: HTTP_STATUS_UNAUTHORIZED, code: "unauthorized", message: "no acceptable credential: sid cookie, Bearer JWT or Bearer PAT required" });
    },
  };
}
