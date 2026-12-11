# ADR-0106: What a formalism is - one versioned layer, named @owner/name

- Status: draft (date-opened: 2026-12-11; acceptance per ADR-0011)
- Date: 2026-12-11
- Reversal cost: high. The name shape travels through the kernel
  grammar (namespaced declarations), the staging protocol, the write
  door's route shape and the stored records; reversing means a second
  grammar change, a route migration and a schema migration of the
  `layers/` records. The disjoint name spaces, once populated, cannot
  be merged back without renaming every user formalism.

## Context

Rebuild plan item 30 (milestone M5): formalisms as owned entities,
adapted from the original issues #143, #144 and #145 (ADR-0115 there).
Until now a layer written by a user claimed a bare name in the same
alphabet as the built-in corpus, and the write door of item 29 kept
the built-ins safe by refusal lists: the staging protocol carried the
built-in signature and answered built-in-occupied / built-in-edited.
That guard is honest but negative: nothing in the name itself says
whose formalism it is, and shadowing is prevented only because every
protocol remembers to check. The plan asks the structural answer
(ADR-0115): what a formalism is, who names it, and the end of
built-in shadowing in the shared store.

## Options considered

1. Keep the bare name space with the refusal guard of item 29.
   Rejected: the guard is a discipline, not a structure; one forgetful
   caller and a user layer masks a built-in. The plan asks for the end
   of shadowing, not for one more refusal.
2. Per-user prefixes by convention (`alice/my-layer`) without a
   grammar marker. Rejected: the prefix is then indistinguishable from
   a path or a future grouping, and the reference grammar already
   writes `@user/name` for cross-user references - declarations should
   read the same way.
3. Namespaces as a separate registration step before the first
   publish. Rejected: an account already is a namespace (ADR-0104's
   ownership records, ADR-0105's subjects); making the owner derive
   from the credential keeps one source of truth and no new surface to
   administer.
4. One formalism per bare name with an owner column in the record
   (the original's `users`-table shape). Rejected: the name still
   collides with the built-in alphabet, and ownership becomes data to
   check instead of a shape that cannot collide.
5. The namespaced identity below, with a dedicated staging verdict.
   Chosen.

## Decision

1. One formalism is one versioned layer. A built-in formalism is a
   kernel layer named by a bare identifier - the corpus alphabet; a
   user formalism is named `@owner/name`, both segments written as
   the .ld grammar writes identifiers. The kernel declaration grammar
   accepts the namespaced form (`layer @owner/name`, the diagnostic
   `layer-name-expected` on a malformed one); references already read
   `@user/name` and are unchanged.
2. The two name spaces are disjoint by construction: a user formalism
   can never be named what a built-in is named. The end of built-in
   shadowing in the shared store is structural, not a refusal: the
   bare-name space is the kernel's alone.
3. The owner segment is the account's namespace, derived from the
   authenticated subject by `subjectNamespace` (the store slug made
   writable by the grammar, injectively: a leading dash becomes an
   underscore the slug alphabet never emits). Nobody names a
   formalism inside another account's namespace: the write door
   (`PUT /api/layers/:owner/:name`) answers 403 when the owner
   segment is not the caller's own namespace, and the staging
   protocol refuses a bare or foreign claim from the source itself -
   the dedicated `namespace-refused` verdict (one verdict per claim,
   in the spirit of bedrock-occupied, original issue #144).
4. A formalism is born namespaced, drafts included: a session
   addition claims `@owner/name` at draft time, and publication is a
   status change, never a rename.
5. The shared-layer record carries a `status` whose only value in
   M5 is `draft`; moving a formalism out of draft - the freeze - is
   M6's work (original ADR-0116, versioning included), never a
   write-endpoint state flip. The record's `schema_version` moves to
   2; a version 1 record parses as a draft, the only status it could
   have carried.
6. The built-in refusals of item 29 stay wired in the staging
   protocol and the write acts as defense in depth (ADR-0103 decision
   4): after this ADR a namespaced claim cannot equal a bare
   built-in, but the protocols still refuse their signature, so no
   future caller can forget it.

## Consequences

- The publish route changes shape: `PUT /api/layers/:name` becomes
  `PUT /api/layers/:owner/:name`, and a bare-name publish now answers
  the router's truth (405 with the read verb). The read API of item
  23 keeps serving both spaces through its parametric route.
- The editor session's additions carry full formalism names; a draft
  is publishable only under the name it was drafted with.
- Aggregation (one owner, many formalisms), visibility and sharing
  stay deferred: visibility and the local-first UX are item 31, the
  freeze and semantic versioning are M6. This ADR names the entity
  and its owner; it does not yet say who may read it.
- The negative: a user cannot claim a short bare name, and every
  client of the write API moves to the namespaced path. The
  compensation is that no refusal list is needed for the name space
  itself, and the store keys (`layers/`, `layer-owners/`) now hold
  names that cannot collide across accounts.
