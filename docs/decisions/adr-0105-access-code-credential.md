# ADR-0105: The access-code credential and the minimal administration surface

- Status: draft (date-opened: 2026-12-11; acceptance per ADR-0011)
- Date: 2026-12-11
- Reversal cost: medium. The credential is a fourth branch of the
  credential checker and three routes; reversing means removing that
  branch, the routes and this ADR, while the stored records
  (`access-codes/`, and the `users/` records of ADR-0104) stay valid
  contracts. No other credential changes shape.

## Context

Rebuild plan item 28 (milestone M5): per-user scoping and access codes,
adapted from the original issues #140, #142 and #87 (ADR-0114 there).
The product needs a low-friction credential for the workshop table: a
code someone types once, without an OIDC round trip. ADR-0103
established three credentials (sid cookie, Bearer JWT, Bearer PAT) and
stated that no static access token exists; ADR-0104 already recorded
that M5 supersedes that sentence - the plan itself says the access code
is "the one static credential kept alongside the OIDC credentials, by
design". The account records this credential resolves to are the
versioned `users/` records of ADR-0104, and the audit rule of issue 06
applies: the codes live in the one `StateStore`, not a dedicated SQL
table like the original's `users` table.

## Options considered

1. No static credential at all - OIDC only. Rejected: the plan keeps
   the code by design, and the workshop table needs a credential that
   works without an IdP account.
2. The original schema: a dedicated `users` SQL table with the code
   hash as a UNIQUE column. Rejected: a second persistence surface
   bypasses the one `StateStore` contract (audit rule, issue 06).
3. Storing clear codes. Rejected: any store read is a disclosure.
   Only the SHA-256 hash is stored - and the hash doubles as the store
   identifier, so a lookup is one keyed read, no scan.
4. A slow password hash (bcrypt, argon2). Rejected here, deliberately:
   the store identifier IS the hash, and a slow hash cannot serve as a
   keyed lookup. The code is a self-chosen shared secret of at least 8
   characters at workshop scale, not a reused password; a future
   hardening that adds per-installation salts or key derivation must
   then move the identifier (a schema migration of the namespace), and
   this ADR does not pretend otherwise.
5. Admin role stored only in the record. Rejected as the sole source:
   the first admin could never exist without hand-editing the store.
   The ADMIN_SUBJECTS setting is the bootstrap override on top of the
   record's role.

## Decision

1. The `x-access-code` header is the fourth credential, resolved after
   the session cookie and the Bearer credentials (that precedence
   order). Only the SHA-256 hex hash of the trimmed code is stored,
   under `access-codes/<hash>`; the hash fits the store identifier
   alphabet, no slug encoding is needed. The record
   (`schema_version`, `subject`, `issued_at`) says which subject the
   code resolves to. Neither the clear code nor its hash is ever
   logged.
2. The consent route `POST /api/users` is public by design: the body
   (`display_name`, `access_code` of at least 8 characters after
   trimming) is the credential being created. The account subject is
   synthetic and derived from the code (`code-<hash>`), so it is
   unique per code; a replayed code answers 409 `access-code-taken`.
   Both writes are `setIfAbsent` - append-only, never an overwrite.
3. The legacy shared code stays as a fallback: the optional ACCESS_CODE
   setting maps to the fixed shared identity (subject `shared-code`).
   Unset means no fallback; the shared code remains the one code that
   grants no personal account.
4. Accounts are created on demand: `/auth/me` (the profile door)
   ensures the caller's `users/` record exists on first authenticated
   contact, display name from the identity, role `user`, append-only.
   `/auth/me` also reports the account's role.
5. Minimal administration: `GET /api/admin/users` lists the account
   records; `POST /api/admin/users/revoke` deletes one account record
   and every access code resolving to its subject (revocation frees
   the codes). Both are credential-checked and gated on the effective
   admin role: the record's role, or the ADMIN_SUBJECTS bootstrap
   override. A non-admin gets the truthful 403, an unknown subject
   the truthful 404.

## Consequences

Resource scoping itself - owner-scoped writes on layers and
formalisms - is issue 29's door work; this decision delivers the
identity and the account surface it scopes with. A whoami-style
profile endpoint for the workshop API rides the issue 23 review queue.
The codes are revocable but not server-issued: a rotation or
self-service issuance endpoint is a later addition, as is linking a
code account to an OIDC subject (the issue 31 UX). ADMIN_SUBJECTS is
operator trust: it grants admin to subjects by configuration, so the
operator must treat that setting as privileged. The PostgreSQL store
serves every lookup here through the same keyed reads and namespace
scans as the verdicts - no migration was needed and none was shipped.
