import { createHash } from "node:crypto";

// The hashing of the access-code credential (issue 28, ADR-0105
// draft): node:crypto lives in the infrastructure layer, the record
// contract (models/accessCodes.ts) stays pure. The hash is the store
// identifier itself, so only a fast hash can serve as a lookup key -
// the ADR records why a slow password hash was not chosen here.

/** The SHA-256 hash of one access code, as 64 lowercase hex digits. */
export function hashAccessCode(options: { readonly code: string }): string {
  return createHash("sha256").update(options.code).digest("hex");
}
