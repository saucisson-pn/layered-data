# ADR-0104: Optional user accounts on the one state store

- Status: draft (date-opened: 2026-12-11; acceptance per ADR-0011)
- Date: 2026-12-11
- Reversal cost: low. The records are additive namespaces of the
  existing store (`users/`, `layer-owners/`), no HTTP surface is born
  in this issue, and no schema migration was needed; reversing means
  deleting `server/models/users.ts` and this ADR. Wiring the records
  into routes (issues 28 and 29) is what raises the reversal cost - it
  has not happened yet.

## Context

Rebuild plan item 27 (milestone M5): the optional-accounts decision and
the users and layer-ownership schema, adapted from the original
ADR-0114. The product direction is real per-user accounts with
ownership of formalisms and layers - and accounts must stay optional:
anonymous use remains 100% local in the browser, invisible to other
users. Two earlier decisions shape the adaptation. Since M3
(ADR-0103), a caller identity is an OIDC subject, established by the
sid cookie, a Bearer JWT or a Bearer PAT; there is no local user
table to migrate, an account binds to a subject. Since M1 (issue 06),
every server-side state is born against the one `StateStore` contract
(in-memory locally, PostgreSQL on the deployed daily), and the audit
rule says later milestones only add store types and migrations.

## Options considered

1. Dedicated `users` and `user_layers` SQL tables, the original
   ADR-0114 schema. Rejected: a second persistence surface bypasses
   the StateStore contract, breaking the issue 06 audit rule; and none
   of the M5 access paths needs relational columns. Every lookup is
   keyed (a user by subject, an access code by hash, an ownership by
   layer name), and the composite primary key `(namespace, identifier)`
   already serves both the point reads and the `keys(namespace)` scans
   of the future listings, because a B-tree serves constraints on its
   leading column.
2. A bespoke in-memory account service. Rejected: not durable on the
   deployed daily, and again outside the contract.
3. Users and layer ownership as versioned records of the existing
   state store, in dedicated namespaces. Chosen.

## Decision

- **User records** (`users/` namespace, identifier: slug of the OIDC
  subject): `schema_version`, `subject`, `display_name`, `role`
  (`user` | `admin`), `created_at`. Account creation lands through
  `setIfAbsent`: a replayed or raced creation never silently
  overwrites an existing account. No record is ever created for an
  anonymous user - anonymous work stays in the browser, exactly as in
  the original decision.
- **Layer-ownership records** (`layer-owners/` namespace, identifier:
  slug of the layer name): `schema_version`, `layer_name`,
  `owner_subject`, `owned_since`. The records are born here because
  ownership is the schema half of item 27; the door checks that read
  them land with the write API (issue 29), and the `@user/name`
  namespacing builds on them (issue 30). Layers themselves are still
  in review on `daily` (issue 23, PR #108), so nothing wires these
  records to a route in this issue - they exist, tested, and wait.
- **Personal access codes** (issue 28): a personal code resolves by
  hash through an `access-codes/` namespace record pointing at the
  subject; the legacy shared code is kept as a fallback, mapping to
  the shared identity, so existing deployments do not break. This
  supersedes exactly one sentence of ADR-0103 ("No static access
  token exists", about the M3 middleware): plan item 28 deliberately
  keeps `x-access-code` as the one static credential alongside the
  OIDC credentials. ADR-0103 is never edited (the ADR rules); this
  section is the supersession record.
- **Schema migration: none.** The M1 store schema already hosts every
  M5 record; the record contracts carry `schema_version` and reject
  unknown versions loudly at read time (engineering-rules F5), so
  future shape changes migrate as versioned records. The migration
  machinery (connect-time `MIGRATION_STATEMENTS`, numbered initdb
  files) stays ready for the first change that actually needs DDL -
  shipping a redundant index to satisfy a label would be noise.
- **Roles**: `user` (the default of a created account) and `admin`.
  The admin surface (list users, revoke access codes, quotas) is born
  with the administration routes of issue 28; only the role vocabulary
  is fixed here.

## Consequences

- Ownership becomes expressible as data, which is the gate for issues
  28 to 31: per-user scoping, the write API's 403s, `@user/name`
  namespaces, visibility rules.
- One durability, backup and contract-suite story covers accounts too:
  any store implementation that passes the contract suite serves them.
- No referential integrity: uniqueness comes from the store key (one
  subject, one layer name), and cross-record references (an ownership
  pointing at a subject) are enforced by the services, not by the
  database. Accepted: the scale is a workshop, and the alternative is
  a second persistence surface.
- Admin listings are namespace scans filtered in memory - acceptable
  at the intended scale, to be measured before that assumption is
  stretched.
- This ADR is a draft: the human owner accepts or refuses it
  (`needs-human`); the records it describes are born but unwired
  until then.
