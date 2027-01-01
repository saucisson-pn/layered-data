# ADR-0113: N8 validation console - versioned scenarios, PostgreSQL verdicts, GitHub audit mirror

- Status: draft (date-opened: 2027-01-01; acceptance per ADR-0011;
  labeled `needs-human` - issue #238, drafted by the agent, arbitrated
  by the human owner)
- Date: 2027-01-01
- Supersedes: ADR-0102 upon acceptance; this record remains draft and
  ADR-0102 is marked superseded-by-draft pending owner acceptance.
- Reversal cost: low for this documentation-only phase, high after
  verdicts exist. Reverting the documents is a normal revert. Reversing
  an implemented console requires preserving PostgreSQL records and
  JSONL exports, migrating their namespace, and retiring the replacement
  routes without losing the audit trail.

## Context

ADR-0102 and the first review panel took manual tests from open pull
request bodies. That queue loses scenarios when a pull request merges,
and the historical bodies contain placeholders, foreign identifiers,
missing sections, and unverified evidence claims. Authentication alone
also exposed more than the intended owner-only boundary. The deployed
health endpoint has reported the in-memory store, which cannot make a
verdict durable.

N8 already names the desired validation console. This instance needs
one replacement mechanism, not a third queue beside the old panel and a
new console. The owner selected PostgreSQL as the authoritative verdict
store and GitHub JSONL as its audit export; template N8.4 currently
describes the reverse authority. That adaptation must be explicit.

## Options considered

1. Keep open-PR-body scenarios and patch their identifiers. Rejected:
   merged scenarios still disappear, prose remains unstructured, and
   progress, revisions, and build binding stay ambiguous.
2. Make GitHub JSONL the primary authority, as template N8.4 describes.
   Rejected by the owner for this instance: guided progress and final
   verdicts need transactional server state and a real PostgreSQL
   restart test.
3. Add a new console beside ADR-0102. Rejected: two queues and two
   verdict contracts would divide acceptance and correction workflows.
4. Adopt N8 with versioned YAML scenarios, a deterministic build
   manifest, PostgreSQL through StateStore, and an idempotent GitHub
   JSONL mirror; replace ADR-0102 rather than coexist with it. Chosen.

## Decision

### 1. Authorities and build inputs

- `docs/validations/v-<PR>.yaml` files are the authoritative scenario
  definitions. Pull request bodies and issues are evidence, never the
  scenario queue.
- A deterministic JSON manifest is generated from those files and
  checked into the build. CI regenerates it and fails on any diff.
  Scenarios and steps retain their declared order; serialization is
  canonical; `scenario_sha256` hashes the canonical scenario content.
- `BUILD_SHA` is injected by deployment and served by the server. The
  browser never receives a hard-coded build identity.
- PostgreSQL through the existing StateStore contract is authoritative
  for mutable progress and final verdicts. `docs/validations/verdicts.jsonl`
  is an append-only audit mirror exported from PostgreSQL, never a
  second authority.

### 2. Scenario contract

Schema version 1 carries `schema_version`, `id`, `pull_request`, and
optional `issue` and `flag`. Ready scenarios provide French and English
`summary` and `prerequisites`, plus ordered steps with stable step IDs,
localized `action` and `expected`, and optional internal `deep_link`.
A top-level internal `deep_link` drives the initial **Take me there**
action. `oracles` contains only claims verified against actual CI or
review evidence; candidate prose is not promoted automatically.

Historical metadata comprises `origin`, `introduced_in`, `backfill_pr`,
`backfill_batch`, `provenance`, `source_url`, and `review_status`.
Review status is `draft`, `needs-human`, or `ready`; only `ready`
enters the owner queue. Missing translations or expected results,
unsafe links, and unverified required fields block promotion.

Disposition is exactly one of `scenario`, `none`, `superseded`, or
`blocked`. The last three require justification, evidence links, and
reviewer identity. Duplicate scenario or step IDs, external or unsafe
deep links, unverified oracles, and unjustified non-scenario dispositions
are rejected. Filename, scenario ID, and source pull request normally
match. The documented backfill path permits the adding pull request to
differ through `backfill_pr`; it never permits an arbitrary source
mismatch. Legacy identifiers remain audit metadata.

### 3. Historical backfill

Every pull request merged into `daily` receives exactly one reviewed
disposition. Closed-but-unmerged pull requests are evidence-only and
never independent queue entries. Replacement relationships are
resolved before reusing text or identifiers.

`introduced_in` records the resolved original merge commit, never the
pull request head substituted for it. A historical verdict targets the
current `daily` build containing the backfill; its `build_sha` records
that build actually tested. A verdict is never written as though it had
been recorded on the original build. Draft extraction preserves raw
candidate text and missing fields without inventing translations,
expectations, links, successful commands, or approval.

Backfill is complete only when every historical merged pull request has
a reviewed disposition and every applicable scenario has a final
outcome. `blocked` prevents completion.

### 4. Queue and revision semantics

A ready `scenario` with no final verdict for `(scenario_id,
scenario_sha256, owner)` is pending. It remains pending across
unrelated deployments and is presented with the current `build_sha`.
A final verdict removes that revision from the pending queue. Changed
scenario content changes `scenario_sha256` and creates a new revision
to review and test.

`none` and `superseded` never enter the queue. `blocked` remains
visible in campaign reporting. Draft and `needs-human` scenarios remain
in the review report, not the owner-ready queue. Submissions from a
stale build or scenario hash are rejected with `409`.

### 5. Guided console and access

`GET /api/validations` returns `schema_version`, the current `build_sha`,
applicable scenarios, campaign progress, and recent verdicts.
`/review` is the owner queue; `/review/v-<PR>` is the guided scenario.
The interface exposes objective, prerequisites, ordered actions and
expected results, per-step observed-result notes, verified oracles,
**Take me there**, saved progress and resume, **Validate**, and
**Refuse** with a mandatory comment. Deep links are validated internal
routes. Versioned seeded state never overwrites existing work without
confirmation. Review routes do not wait for the unrelated corpus.

Endpoints are owner-only. Anonymous callers receive `401`;
authenticated non-owners receive `403`. The server derives the OIDC
subject, verdict ID, and timestamp. Malformed input and a refusal
without a comment receive `400`; stale build, stale scenario hash, and
duplicate final verdict receive `409`.

### 6. Progress and final verdicts

`PUT /api/validations/{id}/progress` stores mutable draft progress for
the owner and scenario revision through `StateStore.set`.
`POST /api/validations/{id}/verdicts` requires `build_sha` and
`scenario_sha256`, then uses `setIfAbsent` for the final record.
Logical uniqueness is `(scenario_id, scenario_sha256, owner)`; the
verdict value also stores the tested `build_sha`, original
`introduced_in`, origin, backfill batch, comment, and timestamp.

No verdict is considered durable while the health endpoint reports
`store: memory`. Production must configure `DATABASE_URL`, use the
PostgreSQL StateStore, and pass a real restart persistence test.

### 7. GitHub synchronization

For each unexported verdict, synchronization appends the complete
record to JSONL, comments on the source pull request with the agreed
label, and opens one correction issue per refusal containing the owner
comment and scenario provenance. `verdict_id` is the idempotency key
for ledger lines, comments, and issues. Repeated runs create no
duplicates. A GitHub outage never deletes or rolls back the
authoritative PostgreSQL verdict. Export commits use the approved agent
workflow.

### 8. Proposed `daily` to `main` gate and override

Pending or `blocked` required scenarios prevent `daily` from merging
into `main` by default. The owner may record an explicit override with
identity, reason, scope, timestamp, build SHA, and affected scenario
revisions. The override is stored in PostgreSQL and exported to JSONL;
a label alone is insufficient. Administrative issue closure is not an
override.

The merge driver must implement and test this gate before it is
claimed active. Coverage proofs and validation dispositions remain
separate checks. Until that integration and ADR acceptance land, issue
#238 remains `needs-human` and no green merge claim may rely on this
proposed gate.

### 9. Protocol resolution and rollout

Upon acceptance, this ADR supersedes ADR-0102 and the conflicting
primary-store clauses of template N8.4 for this instance. The rebuild
plan no longer resolves a divergence by silently preferring one prose
document: the explicit instance adaptation governs here, and any new
conflict is escalated.

The replacement uses `VALIDATION_CONSOLE_ENABLED`, default `0`. The old
open-PR-body panel and `review-verdicts` contract are retired by the
implementation migration, not extended indefinitely beside a third
mechanism. Draft status and the flag keep the new console inactive
until owner acceptance.

## Consequences

- Historical review is explicit work: the baseline's 70 merged pull
  requests require reconciliation, never bulk auto-approval.
- CI must detect manifest drift; production must prove PostgreSQL
  restart durability before verdicts are trusted.
- JSONL export is eventually consistent: outages delay audit copies but
  cannot erase verdicts.
- Owner-only authorization and revision hashes add operational
  complexity. Migration must preserve records and never run two queues.

## Planned code anchors

Later phases implement `docs/validations/`, the manifest generator,
owner-only routes and StateStore adapters, `/review` and
`/review/v-<PR>`, GitHub synchronization, and the merge gate. These are
plan targets, not existing implementation.
