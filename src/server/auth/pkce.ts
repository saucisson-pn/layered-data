// PKCE S256 helpers plus state and nonce generation for issue 18.
// Randomness is injected at the edge so tests can pin it.

import { createHash, randomBytes } from "node:crypto";

export type RandomBytes = (size: number) => Buffer;

export const defaultRandomBytes: RandomBytes = (size) => randomBytes(size);

function randomToken(sizeBytes: number, random: RandomBytes): string {
  return random(sizeBytes).toString("base64url");
}

/** RFC 7636 code verifier: 32 random bytes, base64url encoded. */
export function createCodeVerifier(options?: { randomBytes?: RandomBytes }): string {
  return randomToken(32, options?.randomBytes ?? defaultRandomBytes);
}

/** RFC 7636 S256 code challenge for a verifier. */
export function codeChallengeS256(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

/** Opaque state parameter binding the callback to a login attempt. */
export function createState(options?: { randomBytes?: RandomBytes }): string {
  return randomToken(16, options?.randomBytes ?? defaultRandomBytes);
}

/** Opaque nonce bound to the id_token of a login attempt. */
export function createNonce(options?: { randomBytes?: RandomBytes }): string {
  return randomToken(16, options?.randomBytes ?? defaultRandomBytes);
}
