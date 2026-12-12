import { InvalidAuthTokenError } from "./errors.ts";
import type { JsonValue } from "./json.ts";

// The authentication domain model (issue 18, ADR-0103 draft): the
// shapes of a verified identity, of raw JWT claims, and the pure
// claim validation (iss/aud/exp/nbf with the clock leeway). Pure
// domain - no Node builtin, no crypto: signature verification lives in
// the infrastructure layer, this module only judges decoded claims.

/** Clock leeway accepted on exp/nbf, in seconds (NTP drift tolerance). */
export const JWT_LEEWAY_SECONDS = 60;

/** The session cookie name. */
export const SESSION_COOKIE_NAME = "sid";

/** A session identifier, produced by sessionId only. */
export type SessionId = string & { readonly __sessionId: "SessionId" };

/** Brands a non-empty string as a SessionId. */
export function sessionId(value: string): SessionId {
  if (value === "") {
    throw new InvalidAuthTokenError({ violation: "session id must be non-empty" });
  }
  return value as SessionId;
}

/** The identity of an authenticated caller, after any credential. */
export interface AuthIdentity {
  readonly subject: string;
  readonly name: string | undefined;
  readonly email: string | undefined;
  /** Which credential produced the identity: session, jwt, pat or access-code. */
  readonly via: "session" | "jwt" | "pat" | "access-code";
}

/** The raw claims of a JWT, as decoded and shape-validated. nbf is
 * optional per OIDC Core §2: some IdPs (Zitadel included) never emit it. */
export interface JwtClaims {
  readonly iss: string;
  readonly aud: string | string[];
  readonly sub: string;
  readonly exp: number;
  readonly nbf: number | undefined;
  readonly iat: number;
  readonly nonce: string | undefined;
  readonly name: string | undefined;
  readonly email: string | undefined;
}

/** Fields of validateJwtClaims. */
export interface ValidateJwtClaimsOptions {
  readonly claims: JwtClaims;
  readonly issuer: string;
  readonly audiences: readonly string[];
  /** The current time in seconds since the epoch. */
  readonly now: number;
  readonly leewaySeconds: number;
}

/**
 * Validates decoded JWT claims against the expected issuer and
 * audiences and the clock, throwing InvalidAuthTokenError naming the
 * violated rule. aud accepts the claim being a single string or a
 * list; every expected audience must be present.
 */
export function validateJwtClaims(options: ValidateJwtClaimsOptions): JwtClaims {
  const { claims, issuer, audiences, now, leewaySeconds } = options;
  if (claims.iss !== issuer) {
    throw new InvalidAuthTokenError({ violation: `issuer mismatch: expected ${issuer}` });
  }
  const claimAudiences = typeof claims.aud === "string" ? [claims.aud] : claims.aud;
  if (!audiences.some((audience) => claimAudiences.includes(audience))) {
    throw new InvalidAuthTokenError({ violation: "no accepted audience present in aud" });
  }
  if (claims.exp + leewaySeconds < now) {
    throw new InvalidAuthTokenError({ violation: "token is expired" });
  }
  if (claims.nbf !== undefined && claims.nbf - leewaySeconds > now) {
    throw new InvalidAuthTokenError({ violation: "token is not yet valid" });
  }
  return claims;
}

/** The decoded parts of a compact JWT. */
export interface DecodedJwt {
  readonly header: Record<string, JsonValue>;
  readonly claims: JwtClaims;
  readonly signature: Uint8Array;
  /** The signing input: "<header>.<claims>" as received. */
  readonly signingInput: string;
}

/** Decodes one base64url segment into bytes, pure (no Node global). */
function decodeBase64Url(segment: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(segment)) {
    throw new InvalidAuthTokenError({ violation: "JWT segment is not base64url" });
  }
  const base64 = segment.replace(/-/g, "+").replace(/_/g, "/");
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const bytes: number[] = [];
  let accumulator = 0;
  let bits = 0;
  for (const character of base64) {
    accumulator = (accumulator << 6) | chars.indexOf(character);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((accumulator >> bits) & 0xff);
    }
  }
  return new Uint8Array(bytes);
}

/** Decodes one base64url segment into a UTF-8 string, pure. */
function decodeBase64UrlText(segment: string): string {
  const bytes = decodeBase64Url(segment);
  let text = "";
  for (const byte of bytes) {
    text += String.fromCharCode(byte);
  }
  return decodeURIComponent(escape(text));
}

/**
 * Decodes the three base64url segments of a compact JWT and parses
 * header and claims as JSON, throwing InvalidAuthTokenError on any
 * malformed shape. The signature is NOT verified here.
 */
export function decodeJwtSegments(token: string): DecodedJwt {
  const parts = token.split(".");
  if (parts.length !== 3) {
    throw new InvalidAuthTokenError({ violation: "a compact JWT has exactly three segments" });
  }
  const [headerPart, claimsPart, signaturePart] = parts as [string, string, string];
  let header: unknown;
  let claimsPayload: unknown;
  try {
    header = JSON.parse(decodeBase64UrlText(headerPart)) as unknown;
    claimsPayload = JSON.parse(decodeBase64UrlText(claimsPart)) as unknown;
  } catch (error) {
    throw new InvalidAuthTokenError({
      violation: "JWT header and claims are not valid base64url-encoded JSON",
      cause: error,
    });
  }
  if (typeof header !== "object" || header === null || typeof claimsPayload !== "object" || claimsPayload === null) {
    throw new InvalidAuthTokenError({ violation: "JWT header and claims must be JSON objects" });
  }
  return {
    header: header as Record<string, JsonValue>,
    claims: parseJwtClaims(claimsPayload as Record<string, JsonValue>),
    signature: decodeBase64Url(signaturePart),
    signingInput: `${headerPart}.${claimsPart}`,
  };
}

/**
 * Shape-validates raw claims into JwtClaims, throwing
 * InvalidAuthTokenError on any wrong field type: iss/sub as strings,
 * aud as string or string list, exp/iat as finite numbers, nbf as a
 * finite number when present (optional per OIDC Core), and the optional
 * nonce/name/email as strings when present.
 */
export function parseJwtClaims(record: Record<string, JsonValue>): JwtClaims {
  const requireString = (field: string): string => {
    const value = record[field];
    if (typeof value !== "string" || value === "") {
      throw new InvalidAuthTokenError({ violation: `claim ${field} must be a non-empty string` });
    }
    return value;
  };
  const requireNumber = (field: string): number => {
    const value = record[field];
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new InvalidAuthTokenError({ violation: `claim ${field} must be a finite number` });
    }
    return value;
  };
  const aud = record.aud;
  if (typeof aud !== "string" && !(Array.isArray(aud) && aud.every((entry) => typeof entry === "string"))) {
    throw new InvalidAuthTokenError({ violation: "claim aud must be a string or a string list" });
  }
  const optionalString = (field: string): string | undefined => {
    const value = record[field];
    return typeof value === "string" ? value : undefined;
  };
  // nbf is optional (OIDC Core §2): absent means no not-before check,
  // but a present non-finite-number nbf is still a typed violation.
  const optionalNumber = (field: string): number | undefined => {
    const value = record[field];
    if (value === undefined) {
      return undefined;
    }
    return requireNumber(field);
  };
  return {
    iss: requireString("iss"),
    aud,
    sub: requireString("sub"),
    exp: requireNumber("exp"),
    nbf: optionalNumber("nbf"),
    iat: requireNumber("iat"),
    nonce: optionalString("nonce"),
    name: optionalString("name"),
    email: optionalString("email"),
  };
}

/**
 * Serializes an identity to its wire shape, shared by /auth/me and
 * /api/whoami (issue 23): the optional name and email travel as null,
 * so one response shape answers every identity.
 */
export function authIdentityToJson(identity: AuthIdentity): JsonValue {
  return { subject: identity.subject, name: identity.name ?? null, email: identity.email ?? null, via: identity.via };
}
