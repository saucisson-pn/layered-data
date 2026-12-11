import type { IncomingMessage } from "node:http";
import { HttpError, InvalidAuthTokenError } from "../../models/errors.ts";
import { SESSION_COOKIE_NAME, sessionId } from "../../models/auth.ts";
import type { AuthIdentity } from "../../models/auth.ts";
import type { AuthConfig } from "../../models/settings.ts";
import { HTTP_STATUS_UNAUTHORIZED } from "../http.ts";
import { logEvent } from "../logger.ts";
import { hashAccessCode } from "./accessCodes.ts";
import type { JwksClient } from "./jwks.ts";
import { identityFromClaims, verifyRs256Jwt } from "./jwt.ts";
import type { OidcClient } from "./oidc.ts";
import type { SessionStore } from "./sessions.ts";
import { resolveAccessCode } from "../../services/users.ts";
import type { StateStore } from "../../services/ports.ts";

// The credential middleware (issue 19, extended by issue 28,
// ADR-0105 draft): /api/* accepts four credentials - the sid session
// cookie, a Bearer JWT verified locally against the JWKS, a Bearer
// personal access token validated by introspection, and the
// x-access-code header resolved by its SHA-256 hash through the one
// StateStore. The access code is the one static credential, kept by
// design alongside the OIDC credentials; ADR-0103's "no static access
// token exists" is superseded, as ADR-0104 already records. When
// AUTH_DISABLED=1 (local development only, refused in production by
// loadConfig) every request gets the development identity. Neither a
// clear code nor its hash is ever logged.

/** The identity attached to an authenticated request. */
export interface RequestAuth {
  readonly identity: AuthIdentity;
}

/** Fields of createCredentialChecker. */
export interface CreateCredentialCheckerOptions {
  readonly config: AuthConfig;
  /** The one state store: the access-code credential resolves through it. */
  readonly store: StateStore;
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

/** The subject of the shared-code fallback identity. */
export const SHARED_CODE_SUBJECT = "shared-code";

/** The identity the legacy shared access code resolves to. */
export const SHARED_CODE_IDENTITY: AuthIdentity = {
  subject: SHARED_CODE_SUBJECT,
  name: "shared-code holder",
  email: undefined,
  via: "access-code",
};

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

/** Extracts the trimmed x-access-code header value, if any. */
function accessCodeHeader(request: IncomingMessage): string | undefined {
  const header = request.headers["x-access-code"];
  if (typeof header !== "string") {
    return undefined;
  }
  const code = header.trim();
  return code === "" ? undefined : code;
}

/** Resolves the x-access-code credential: shared-code fallback, then hashed personal lookup. */
async function checkAccessCode(options: {
  readonly code: string;
  readonly store: StateStore;
  readonly sharedCodeHash: string | undefined;
}): Promise<AuthIdentity> {
  const { code, store, sharedCodeHash } = options;
  const hash = hashAccessCode({ code });
  if (sharedCodeHash !== undefined && hash === sharedCodeHash) {
    logEvent({ level: "DEBUG", event: "auth.access_code.shared", fields: { subject: SHARED_CODE_SUBJECT } });
    return SHARED_CODE_IDENTITY;
  }
  const record = await resolveAccessCode({ store, accessCodeHash: hash });
  if (record === undefined) {
    throw new HttpError({ status: HTTP_STATUS_UNAUTHORIZED, code: "unauthorized", message: "the access code is unknown" });
  }
  // Neither the clear code nor its hash is ever logged: the subject of
  // a consent account embeds the hash, so the trace carries only the via.
  logEvent({ level: "DEBUG", event: "auth.access_code.accepted", fields: { via: "access-code" } });
  return { subject: record.subject, name: undefined, email: undefined, via: "access-code" };
}

/** Creates the credential checker. */
export function createCredentialChecker(options: CreateCredentialCheckerOptions): CredentialChecker {
  const { config, store, sessions } = options;
  const now = options.now ?? (() => Math.floor(Date.now() / 1000));
  const sharedCodeHash =
    config.sharedAccessCode === undefined ? undefined : hashAccessCode({ code: config.sharedAccessCode });
  return {
    async check(request) {
      if (config.disabled) {
        return { identity: DEV_IDENTITY };
      }
      // 1. The sid session cookie.
      const sidCookie = parseCookies(request).get(SESSION_COOKIE_NAME);
      if (sidCookie !== undefined && sidCookie !== "") {
        const session = await sessions.get(sessionId(sidCookie));
        if (session !== undefined) {
          logEvent({ level: "DEBUG", event: "auth.session.accepted", fields: { subject: session.identity.subject } });
          return { identity: session.identity };
        }
      }
      // 2. The Bearer credential: a JWT (three segments, verified
      // locally) or an opaque PAT (introspected).
      const bearer = bearerToken(request);
      if (bearer !== undefined) {
        const jwks = options.jwks;
        const oidc = options.oidc;
        const issuer = config.issuer;
        if (jwks === undefined || oidc === undefined || issuer === undefined) {
          throw new Error("credential checker built without the IdP clients while auth is enabled");
        }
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
      // 3. The x-access-code header (issue 28, ADR-0105 draft).
      const code = accessCodeHeader(request);
      if (code !== undefined) {
        return { identity: await checkAccessCode({ code, store, sharedCodeHash }) };
      }
      throw new HttpError({
        status: HTTP_STATUS_UNAUTHORIZED,
        code: "unauthorized",
        message: "no acceptable credential: sid cookie, Bearer JWT, Bearer PAT or x-access-code header required",
      });
    },
  };
}
