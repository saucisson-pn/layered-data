# ADR-0108: Formalism versioning - workshop-assigned versions, major pinning, one major per closure

- Status: draft (date-opened: 2026-12-12; acceptance per ADR-0011)
- Date: 2026-12-12
- Reversal cost: high. The versioning policy travels through the
  store schema (the formalism-versions records), the freeze (item 36
  is the only writer), the classifier's verdicts (item 33), the
  assembly's diamond and drift rules (item 34) and the workshop UI's
  displayed versions (item 35); reversing means a schema migration
  of the `layer-versions` records and a second protocol change at the
  staging gate. Frozen versions, once published and refined, cannot
  be renumbered: dependents pinned majors against them.

## Context

Rebuild plan item 32 (milestone M6): the versioning policy and the
formalism-versions schema, adapted from the original issues #147 and
#148 (ADR-0116 there). ADR-0106 named the entity - one formalism is
one versioned layer named `@owner/name` - and stopped at the draft
status: every published record is a draft until the workshop's freeze
assigns it a version. But "versioned" needs a policy before it needs
a freeze: who assigns the number, what a `refines` reference pins,
what happens when a dependency moves, and what the assembly refuses.
The original's five rules were arbitrated by the human owner and are
captured here as the normative policy, unchanged in substance; the
rebuild lands them born-final: the schema (this ADR's code anchors)
arrives as a migration of the store schema against the one StateStore
contract, not as the original's SQL table later re-scoped.

## Options considered

1. Author-chosen versions (the author declares the semver at
   publication). Rejected: an author who can choose a number can
   choose it to force or avoid a conflict; conflicts must be
   structural and diagnosed, never negotiated.
2. Monotone versions without levels (a frozen counter per
   formalism). Rejected: the levels carry meaning to dependents - a
   MINOR lift is safe to ride, a MAJOR is not; a flat counter erases
   the boundary the assembly polices.
3. Per-module version isolation (each assembly pins its own majors,
   Maven-alternative style). Rejected with the original: the key
   space is global, one name means one thing per closure; isolation
   would let two majors of the same formalism coexist silently in
   one assembly, which is exactly the ambiguity the diamond rule
   exists to refuse.
4. The five-rule policy below, with the versions as records of the
   one StateStore. Chosen.

## Decision

1. The workshop assigns the level, never the author. At each
   publication of a new version the workshop inspects the diff
   between the previous frozen version and the candidate: PATCH is no
   semantic difference (comments, formatting, reordering with
   identical meaning); MINOR is pure additions (new keys, new
   aliases, no existing key modified or removed, no first provider
   displaced); MAJOR is everything else. The author never declares a
   version number; the classifier (item 33) computes it, the freeze
   (item 36) stamps it. The first freeze of a formalism stamps 1.0.0 -
   the draft replaces semver's 0.x.y zone, a version 0 is never
   stamped.
2. `refines` pins the major; the bare name resolves to the latest
   frozen version of the latest major; drafts never resolve. A draft
   has no version record at all - the absence is structural, not a
   refusal (a draft is private per ADR-0107 and cannot be refined by
   anyone, original issue #144).
3. One major per formalism name per closure. The transitive closure
   of an assembly contains at most one major per formalism name; a
   diamond with divergent majors is a `version-conflict` verdict with
   a diagnostic naming the formalism, the conflicting versions and
   both diamond paths (item 34). Minor divergence within one major
   never conflicts: it resolves to the latest frozen version of that
   major. This mirrors Maven's dependency-convergence rule: the key
   space is global, there is no per-module isolation.
4. Drift policing at assembly. Each frozen version records the
   fingerprint of its certified dump; if a minor lift of a dependency
   changes the measured dump of a host assembly, the assembly emits a
   drift verdict and requires explicit re-certification of the
   dependent. Never a silent behavior change (item 34).
5. Only frozen versions are refinable; acyclicity on majors.
   `refines` may only target a frozen version, and the graph of
   majors (one node per name and major, edges from `refines` pins)
   must be acyclic; a cycle is a staging verdict at the desugaring
   gate (item 34, the staging protocol of issues 29-30 extended).
6. The schema: one formalism-version record per frozen version, in
   the `layer-versions` namespace of the one StateStore, keyed by
   the formalism's name and semver - schema_version 1 (no earlier
   shape exists), the name (a user formalism's `@owner/name`, or a
   built-in's bare name - the addendum below), the semver triple, the
   status `frozen`, the full source snapshot of the frozen layer, the
   freeze instant and the certified dump fingerprint (null until the
   assembly measures it). Both store implementations serve it; the
   bare-name resolution is the schema's read path and lives with the
   schema, the same way the original's `formalism_versions` table
   carried its resolution query.

## Consequences

- The formalism-versions records are append-only in effect: the
  freeze is the only writer, a version stamped once is never edited -
  editing a frozen formalism requires creating a superior version
  (item 36, original ADR-0103).
- Version numbers are computed, so authors cannot choose a major to
  force or avoid a conflict; conflicts are structural and diagnosed.
- Bare-name resolution is stable within a major and moves only when
  a new major is frozen - the classic semver major boundary.
- The classifier is safety-critical and gets a dedicated mutation and
  coverage gate with a documented baseline (item 33, original #162);
  the re-pin harness quantifies the observational impact of changing
  a pinned major (item 35, original #153).
- One freeze mechanism for built-in and user formalisms (item 37):
  the original unified its trunk and user layers late; the rebuild's
  record shape is built-ins-agnostic on purpose, the built-in corpus
  freezes through the same records.
- The negative: `refines` cannot pin anything but a major (no
  minor-level pinning), and a dependent that needs an older minor of
  a major cannot express it - the drift verdict and re-certification
  are the escape hatch, not a pin. Per-account visibility of versions
  follows the formalism's own visibility (ADR-0107): a frozen version
  of a public formalism is public.

## Addendum: the kernel as built-in frozen formalisms (item 37, original #158, #159)

The original unified its trunk and user layers late (original #158);
the rebuild decides it up front, inside the same rules:

- One freeze mechanism: the built-in corpus is stamped into the same
  formalism-version records, through the same stamping core as the
  user freeze - the classifier judges the diff against the last
  stamped version, the next semver is stamped (1.0.0 for a built-in
  the store has never seen), the certified dump fingerprint is
  measured over the assembled corpus. The stamping runs at boot, over
  the catalog the composition root serves; there is no built-in
  freeze door on the wire (the corpus is not owned by any account).
- Idempotent boot: a built-in whose measured fingerprint equals its
  latest stamped fingerprint is unchanged and writes nothing. An
  unchanged corpus boots without a single store write; a changed one
  stamps the classifier's level, and the version numbers only grow -
  a reverted corpus stamps a new patch, never rewrites history.
- The record's name field accepts both shapes (rule 6 above): a user
  formalism's `@owner/name`, or a built-in's bare name. The bare-name
  resolution answers a built-in exactly like a user formalism; the
  drift verdicts compare a built-in dependency's certified
  fingerprint, so a corpus change between two freezes of a dependent
  is a visible drift, not an invisible swap.
- The publication flow (original #159) is one flow for both: a draft
  is born private (ADR-0107), the first freeze is the publication -
  1.0.0, never a 0.x.y - and the visibility rules alone decide who
  reads the frozen record; the frozen version stays refinable
  forever through the fork (item 36). The original's local-mode
  (anonymous) freeze in browser storage is the workshop client's
  local-first flow (M7), the same import door as ADR-0107's local
  layer; the server flow decided here is the one it imports into.
