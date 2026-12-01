// Local RS256 JWT validation with node:crypto (issue 18): no token ever
// leaves the server, signatures are checked against the IdP JWKS, and
// iss/aud/exp/nbf are validated with a 60 s leeway. Errors are values.

import { createPublicKey, verify as cryptoVerify } from "node:crypto";

export type IdTokenClaims = {
  iss: string;
  sub: string;
  aud: string | string[];
  exp: number;
  nbf?: number;
  iat?: number;
  nonce?: string;
} & Record<string, unknown>;

export type JwtHeader = { alg: string; kid?: string; typ?: string };

export type DecodedJwt = {
  header: JwtHeader;
  claims: IdTokenClaims;
  signingInput: string;
  signature: Buffer;
};

export type JwtErrorReason =
  | "malformed"
  | "unsupported-alg"
  | "bad-signature"
  | "claim-iss"
  | "claim-aud"
  | "claim-exp"
  | "claim-nbf"
  | "nonce-mismatch";

export type JwtValidation =
  | { kind: "ok"; claims: IdTokenClaims }
  | { kind: "error"; reason: JwtErrorReason };

function base64UrlToBuffer(segment: string): Buffer {
  return Buffer.from(segment, "base64url");
}

/** Split and decode a compact JWS; returns null when malformed. */
export function decodeJwt(token: string): DecodedJwt | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const header = JSON.parse(base64UrlToBuffer(parts[0]).toString("utf8")) as JwtHeader;
    const claims = JSON.parse(base64UrlToBuffer(parts[1]).toString("utf8")) as IdTokenClaims;
    if (typeof header.alg !== "string" || typeof claims !== "object" || claims === null) return null;
    return {
      header,
      claims,
      signingInput: `${parts[0]}.${parts[1]}`,
      signature: base64UrlToBuffer(parts[2]),
    };
  } catch {
    return null;
  }
}

/** Verify an RS256 signature over the signing input with a JWK. */
export function verifyRs256(options: { decoded: DecodedJwt; jwk: JsonWebKey }): boolean {
  if (options.decoded.header.alg !== "RS256") return false;
  try {
    const key = createPublicKey({ key: options.jwk, format: "jwk" });
    return cryptoVerify("RSA-SHA256", Buffer.from(options.decoded.signingInput), key, options.decoded.signature);
  } catch {
    return false;
  }
}

function audienceMatches(aud: string | string[], expected: string): boolean {
  return Array.isArray(aud) ? aud.includes(expected) : aud === expected;
}

/** Validate iss/aud/exp/nbf with a leeway, plus the optional nonce. */
export function validateClaims(options: {
  claims: IdTokenClaims;
  issuer: string;
  audience: string;
  nowSeconds: number;
  leewaySeconds: number;
  expectedNonce?: string;
}): JwtValidation {
  const { claims, nowSeconds, leewaySeconds } = options;
  if (claims.iss !== options.issuer) return { kind: "error", reason: "claim-iss" };
  if (!audienceMatches(claims.aud, options.audience)) return { kind: "error", reason: "claim-aud" };
  if (typeof claims.exp !== "number" || nowSeconds - leewaySeconds >= claims.exp) {
    return { kind: "error", reason: "claim-exp" };
  }
  if (typeof claims.nbf === "number" && claims.nbf - leewaySeconds > nowSeconds) {
    return { kind: "error", reason: "claim-nbf" };
  }
  if (options.expectedNonce !== undefined && claims.nonce !== options.expectedNonce) {
    return { kind: "error", reason: "nonce-mismatch" };
  }
  return { kind: "ok", claims };
}
