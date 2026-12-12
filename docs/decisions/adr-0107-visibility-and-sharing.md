# ADR-0107: Visibility and sharing - private by default, one mover

- Status: draft (date-opened: 2026-12-12; acceptance per ADR-0011)
- Date: 2026-12-12
- Reversal cost: medium. The visibility field travels through the
  stored records (a schema migration of the `layers/` records), the
  read rules of the layer API and the cross-user payloads; reversing
  means a schema migration and a route removal. The no-leak read
  rule (404, not 403) is cheap to keep and expensive to drop: once
  clients learn to distinguish refusal from absence, the
  distinction becomes contract.

## Context

Rebuild plan item 31 (milestone M5): cross-user visibility consistent
with the Discover/Workshop zones, adapted from the original issues
#141 and #146 (ADR-0114's sharing addendum there). ADR-0106 named the
entity and its owner: one formalism is one versioned layer named
`@owner/name`, and the owner segment is the authenticated subject's
own namespace. But the ADR stopped before saying who may read a
formalism: until now every published record answers any
authenticated caller, and a publish is a de facto broadcast. The plan
asks the sharing question answered structurally: what a stranger may
read, what a refusal may reveal, and who moves a formalism between
the two.

## Options considered

1. Keep the implicit broadcast of items 29-30 (every published
   formalism readable by every account). Rejected: the original's
   Workshop zones assume a private-by-default draft space; a
   publish that cannot be private makes experimentation impossible
   without a second account.
2. 403 on a stranger's read of a private formalism. Rejected: the
   403 leaks that the name exists and is claimed by someone - the
   read API would answer a different question ("does this name
   exist?") than the one it is asked ("may I read it?"). The
   original's Discover zone treats absence and refusal as the same
   answer.
3. Visibility as a publish-time flag on the write door
   (`PUT` body field, set at publication). Rejected: visibility is
   not a property of one write but of the record across writes; a
   replacement would have to restate it and a forgetful client
   silently un-shares.
4. A separate `shared-layers` store for the public ones, moving the
   record on share. Rejected: a move is two writes where one
   suffices, and the record's identity (its key, its owner, its
   schema version) would live in two places.
5. The visibility field with a dedicated mover act, private by
   default. Chosen.

## Decision

1. The shared-layer record carries a `visibility` whose values are
   `private` and `public`; the default is `private`. The record's
   `schema_version` moves to 3: a version 1 or 2 record parses as
   private - the only visibility it could have carried - so nothing
   becomes readable by the migration itself.
2. A fresh claim is born private: publication (the write door of
   item 29) creates the record with `visibility: private`, and a
   replacement by its owner carries the owned record's visibility
   forward. Editing never silently un-shares; only the dedicated act
   below moves visibility.
3. The mover is one act, `setLayerVisibility`, behind its own route
   (`POST /api/layers/:owner/:name/visibility`): the owner segment
   must be the caller's own namespace (403 otherwise), the formalism
   must be claimed by the caller (404 otherwise), and the body is
   exactly one visibility of `private` or `public` (400 otherwise).
   The status and source travel unchanged; the answer is the owner's
   full record.
4. The read rule is structural: the owner reads their formalisms at
   any visibility, every other authenticated account reads the
   public ones alone. A private formalism of another account
   answers 404, not 403 - the same answer as an unclaimed name; a
   refusal would leak that the name exists. This is the read API's
   contract (`GET /api/layers/:owner/:name`), and the listing applies
   it page-wide (`GET /api/shared-layers`: the caller's own
   formalisms at any visibility plus the public ones of others,
   sorted by formalism name, paginated with the shared limit/offset
   contract).
5. The cross-user payloads never carry the owner subject: the
   subject of an access-code account embeds the code hash
   (ADR-0105), which is the owner's private data. The owner
   namespace travels inside the name; the wire shape
   (`SharedLayerWire`) is the record without `owner_subject`.
6. The anonymous flow keeps every local function: this ADR governs
   the shared store alone. The local-first UX of the original
   (browser storage, import on login) is client work landing with
   M7's workshop UI; a formalism that never leaves the browser has
   no visibility to move.

## Consequences

- Three new routes behind the credential checker: the cross-user
  read, the shared listing and the visibility mover; the OpenAPI
  contract documents all three with the no-leak rule stated.
- The listing is the Discover zone's server half: a stranger's page
  contains only public formalisms, and the total is the readable
  total, so pagination cannot be used as an existence oracle either.
- The negative: an owner cannot grant read to one other account
  (there is no per-account sharing, only the public/private pair),
  and un-sharing is instant for clients that already copied the
  source - visibility governs the read API, not a secret. Per-account
  grants are deferred until a client asks for them.
- The freeze of M6 (item 36) publishes drafts; visibility and the
  freeze compose: a published (frozen) formalism is readable
  cross-user only when public, and the mover keeps working on a
  frozen record (its status is not the mover's concern).
