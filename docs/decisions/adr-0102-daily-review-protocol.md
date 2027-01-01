# ADR-0102: Daily review protocol — verdict records, proposed tests, feedback loop

- Status: superseded by draft adr-0113 (owner acceptance pending)
- Date: 2026-12-05
- Reversal cost: low. The mechanism is behind the `DAILY_REVIEW_ENABLED`
  flag (default off) and the PR template section is documentation;
  reversing means deleting the flag-gated routes, the
  `review-verdicts/` store namespace and the template section. No
  schema migration is involved (the namespace is created lazily by the
  first verdict), no external contract exists yet.

## Supersession note

Draft ADR-0113 replaces this open-PR-body queue and its `review-verdicts`
contract upon owner acceptance. This record remains as historical
context; new validation work must not extend it.

## Context

Rebuild plan item 08 (milestone M1): the daily review method needs a
durable, agent-readable record of verdicts on the proposed daily tests
of each pull request, so that a refused test provably opens a
correction issue before `daily` merges into `main`. Since issue 06 the
server has one durable `StateStore` contract (in-memory locally,
PostgreSQL in the deployed daily), so verdict records land there and
survive restarts by construction. The panel UI is out of scope here
(it lands behind authentication in M3, issue 21); this decision covers
the record contract, the HTTP surface and the agent-side loop only.

## Options considered

1. Verdicts as GitHub labels/comments only. Rejected: not durable in
   the product's own store, not readable by the agent without GitHub
   API coupling, and lost on repository re-creation; the plan requires
   durable state from the first deployment.
2. A dedicated table outside the StateStore contract. Rejected:
   issue 06 made the store the single durable-state surface; a second
   persistence path breaks the "no server-side state is ever
   non-durable" rule and duplicates key/namespace discipline.
3. Append-only verdict records under a `review-verdicts/` namespace of
   the StateStore, a flag-gated `/api/review-verdicts` HTTP contract,
   the proposed-daily-tests section in the PR template, and an
   agent-side sync that opens one correction issue per refused test.
   Chosen.

## Decision

- **Record contract** (`server/models/dailyReview.ts`): one
  append-only record per proposed test, keyed
  `review-verdicts/pr-<pull request>-<n>`; schema version stamped by
  the server; a refused verdict must carry a reason; a second record
  for the same test throws `VerdictAlreadyRecordedError`.
- **HTTP surface** (`server/infrastructure/routes/reviewVerdicts.ts`):
  `GET /api/review-verdicts` lists records, `POST` records one
  (201, or 409 on duplicate, 400 on invalid payload), registered only
  when `DAILY_REVIEW_ENABLED=1` (default `0`; the deployed daily sets
  it). Documented in `server/openapi.yaml`.
- **PR template**: the proposed-daily-tests section, one stable
  identifier per manual check, `none` for purely internal work.
- **Feedback loop** (`server/reviewSyncCli.ts`,
  `server/services/reviewSync.ts`): the developer agent reads the
  verdicts and opens one correction issue per refused proposed test
  that no open issue tracks, writing GitHub through `gh` only.
- **Durability**: records go through the `StateStore` contract, so the
  PostgreSQL implementation of issue 06 makes them survive a server
  restart without any change in the service layer.
