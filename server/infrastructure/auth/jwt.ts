import { createPublicKey, verify as verifySignature } from "node:crypto";
import { InvalidAuthTokenError } from "../../models/errors.ts";
import { JWT_LEEWAY_SECONDS, decodeJwtSegments, validateJwtClaims } from "../../models/auth.ts";
import type { AuthIdentity, JwtClaims } from "../../models/auth.ts";
import type { JwksClient } from "./jwks.ts";

// The RS256 JWT verifier (issue 18): decodes the compact token (pure
// model), resolves the signing key from the JWKS by kid, verifies the
// signature with node:crypto, then validates iss/aud/exp/nbf with the
// leeway. Zero new dependencies.

/** Fields of verifyRs256Jwt. */
export interface VerifyRs256JwtOptions {
  readonly token: string;
  readonly jwks: JwksClient;
  readonly issuer: string;
  readonly audiences: readonly string[];
  /** The current time in seconds since the epoch; injectable for tests. */
  readonly now: number;
  readonly leewaySeconds?: number;
}

/**
 * Verifies a compact RS256 JWT end to end and returns its validated
 * claims, throwing InvalidAuthTokenError naming the violated rule.
 */
export async function verifyRs256Jwt(options: VerifyRs256JwtOptions): Promise<JwtClaims> {
  const { token, jwks, issuer, audiences, now } = options;
  const leewaySeconds = options.leewaySeconds ?? JWT_LEEWAY_SECONDS;
  const decoded = decodeJwtSegments(token);
  if (decoded.header.alg !== "RS256") {
    throw new InvalidAuthTokenError({ violation: `unsupported alg ${typeof decoded.header.alg === "string" ? decoded.header.alg : "non-string"}` });
  }
  const kid = decoded.header.kid;
  if (typeof kid !== "string" || kid === "") {
    throw new InvalidAuthTokenError({ violation: "JWT header has no kid" });
  }
  const jwk = await jwks.getKey(kid);
  if (jwk.kty !== "RSA" || jwk.alg !== "RS256") {
    throw new InvalidAuthTokenError({ violation: `JWKS key ${kid} is not an RS256 RSA key` });
  }
  // JsonWebKey carries the RSA public material (n/e) as validated
  // strings from jwks.ts; node:crypto accepts exactly those fields.
  const publicKey = createPublicKey({ key: { kty: jwk.kty, alg: jwk.alg, use: jwk.use, n: jwk.n, e: jwk.e }, format: "jwk" });
  const signingInput = Buffer.from(decoded.signingInput, "utf8");
  const signature = Buffer.from(decoded.signature);
  const valid = verifySignature("RSA-SHA256", signingInput, publicKey, signature);
  if (!valid) {
    throw new InvalidAuthTokenError({ violation: "signature verification failed" });
  }
  return validateJwtClaims({ claims: decoded.claims, issuer, audiences, now, leewaySeconds });
}

/** Fields of identityFromClaims. */
export interface IdentityFromClaimsOptions {
  readonly claims: JwtClaims;
  readonly via: AuthIdentity["via"];
}

/** Maps validated claims to the request identity. */
export function identityFromClaims(options: IdentityFromClaimsOptions): AuthIdentity {
  const { claims, via } = options;
  return { subject: claims.sub, name: claims.name, email: claims.email, via };
}
