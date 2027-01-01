# Layered Data rebuild plan

Work order for an autonomous Vibe Code agent. Goal: rebuild the
layered-data project from scratch in this repository,
`saucisson-pn/layered-data`, using the original repository
`saucisson/layered-data` (branch `daily`, v2.25.0) as the behavioral
reference. The plan is organized in 10 milestones and 59 issues. The
agent creates the milestones and issues in this repository as it goes,
then works them one at a time. Section 8 amends the plan with what the
first instantiation attempt identified between 2026-11-25 and
2026-12-03, and with the template's tooling-package wave of 2026-12-04;
the first-attempt repository was deleted (drafts recovered first,
section 8.1) and rebuilt completely, consuming the template tooling as
the published `saucisson-gabarit` package (section 8.6).

Sequencing principle: the infrastructure comes first, and nothing is
built on a temporary mechanism. Platform, checks, i18n, the state
stores (both implementations) and the daily deployment are in place in
M1; authentication is M3, the layer server M4, users M5, versioning M6,
all before the feature work on the workshop UI. The original was a
prototype that learned by refactoring (one-file server split late, disk
stores replaced by PostgreSQL, static access removed after the fact,
anonymous writes later re-scoped per user); the rebuild is born with
the final shapes. Audit rule, applied throughout, with no exception: no
endpoint, store, gate or access mechanism is created in a form that a
later milestone replaces. Every piece of server-side state is born
against the one store contract, with both implementations (PostgreSQL
for deployment, in-memory for local dev) live from M1; later
milestones only add store types and migrations, never swap a mechanism.
The deployed daily is durable from its first build.

## 1. Scope

Layered Data is a web workshop where definitions are data: formalisms
and models are layers that stack by refinement, read first-wins. The
workshop lets you define formalisms, lint them, and display and
graphically edit models. A Petri net derives from the hypergraph base
layers up to the five philosophers' dinner, and its state space
inherits from the net by late binding. The model comes from the paper
Layered Data: A Modular Formal Definition without Formalisms (PNSE'16).

The functional target is the state of the original branch `daily` as
of 2026-11-26: kernel + corpus of 91 built-in layers, React workshop, a
dependency-free Node server, AI layer generation in two passes with
SSE, a graphical model editor, views, PostgreSQL persistence, user
accounts, formalism versioning and freezing, OIDC authentication via
Zitadel, the common web zones, and the site at `layered-data.linard.fr`.

## 2. Rebuild charter

Reading rights. The agent may read the original repository
`saucisson/layered-data` (branch `daily`: code, tests, docs, closed
issues and milestones) to understand and verify. Reading is for
comprehension, not copying.

Reused as-is, byte for byte (data and norms, not application code):
- `formalisms/**/*.ld`: the corpus (91 built-in layers, 9 tutorial
  layers, 21 sandbox layers). Already in English.
- The ADR texts of the original `docs/decisions/`: the decisions are
  already taken; the rebuild renumbers them into the project series
  (from 0100) and keeps their content, updating them where the new
  naming or implementation diverges.
- The normative kernel specification, rewritten in English (see the
  vocabulary table below) and kept as the judge of the new kernel. The
  French original (`docs/specification.md`) is the source; obligations
  O1 to O18, conformance C1 to C8 and theorems T1 to T3 carry over
  unchanged in substance.

Written from scratch: all TypeScript code (`src/`, `server/`,
`server.ts`, `tests/`, `scripts/`, `e2e/`, `vscode/`), the CI, the
packaging, the ADR instances of the template. The original code is a
behavioral oracle: read it to understand a subtlety, never copy it.
When in doubt, the executable specification and the harnesses decide.

Doctrine. The repository is created from `saucisson-pn/gabarit` at its
current head: constitution (`AGENTS.md`), protocol (`docs/protocol.md`),
rules (`docs/rules.md`), engineering rules, worklog, `gates.yaml`, the
notify channel, the `.vibe/` runtime profile, `allowed-root.txt`. The
instance never copies the drivers: it consumes the published package
`saucisson-gabarit` (template ADR-0018) as a pinned lockfile dependency,
invoked through the single `gabarit` CLI surface, the Makefile targets
thin sugar over its subcommands; template fixes reach the instance as
Dependabot version bumps. Project ADRs are numbered from 0100 (0001 to
0099 belong to the template). Gabarit owns the descriptions of the
shared mechanisms (review, worklog, daily testing); this plan makes no
change to gabarit, it implements what gabarit describes.

Invariants kept from the original:
- Onion architecture: `src/domain/` pure (no React, Node or file
  imports: pure computation on data), `src/application/` (use cases),
  `src/infrastructure/` (effects), `src/presentation/` (React
  components), `App.tsx` as the composition root. The server is Node
  with zero runtime dependencies (stdlib only, `node:crypto` for
  JWT/JWKS).
- Harnesses run under bare Node (native type stripping) and import the
  domain directly; CI replays exactly the local verification chain.
- UI bilingual EN (default) and FR, English fallback; kernel message
  codes in English (see vocabulary below).
- The AI generator proposes, the staging judges; expectations are
  measured, never guessed.

Deployment model. Only the `daily` branch is deployed, continuously, to
`layered-data.linard.fr`. The deployed site is the daily build;
deploying `main` is out of scope for this plan. The agent never
performs VPS-side setup and never touches the Zitadel configuration:
reverse proxy, TLS and `zitadel_populate.py` stay with Alban. The
deploy pipeline itself (CI workflow, SSH key in the openssh format,
canary connection check) is agent work.

## 3. Vocabulary

The original product vocabulary is metaphorical French-English
(geology). The rebuild renames every role and concept to standard
data/engineering English. The corpus `.ld` files keep their comments
as-is (data); code, docs, UI, API and message codes use the new names
only.

| Old name | New name |
| --- | --- |
| `atelier` | the workshop (the application) |
| `carrière`, `quarry` | the layer server (API + shared layer store) |
| `bedrock` | the built-in corpus (built-in layers); verdict codes `built-in-occupied`, `built-in-edited` |
| `colonne stratigraphique` | the layer index (one line per layer, with its refines) |
| `géologue`, `pen`, `survey` | AI layer generation; the selection pass (small model) and the drafting pass (main model); the generation loop |
| `dressing`, `garde` | conditional display rules (display guards) |
| `lentille` | view |
| `garde-robe`, `wardrobe` | theme picker |
| `premier-gagné` | first-wins (unchanged) |
| `fournit` | `provides` (message code) |
| `attendu-trahi` | `expectation-violated` (message code) |
| `gel`, freeze | freeze (unchanged: standard term) |
| zones `Accueil` / `Découvrir` / `Atelier` | zones Landing / Discover / Workshop |

One name per concept everywhere (UI, glossary, docs, message codes):
first-wins spelled one way, one term for view (no lens/viewpoint/facet
mix), no metaphor for visitors.

## 4. Working method

The gabarit protocol applies as-is: `main` merged by the human only,
agent work on `daily`, one issue at a time, one branch per issue
(`feat/<issue>`, `fix/<issue>`), pull requests under about 500 lines,
fast-forward-only merges of the reviewed head through the merge driver
(template ADR-0016: the reviewed SHAs are the landed SHAs, nothing
rewritten, no force-push anywhere, a pushed red commit is never
repaired - new branch, new pull request, supersession by comment then
close), one worklog card per pull request committed at its opening
under its real number, reviewer verdict with zero BLOCKING findings
before merging, a three-attempt budget per issue then `blocked` +
`needs-human`, the escalation list respected (security, secrets,
dependencies, architecture, schema, constitutional files, ADR-worthy
decisions), `make check` before reporting, `make probe-merge` proving
every commit green before the push. The 59 issues are seeded with
machine-readable `Depends on: #N` lines carrying this plan's
dependency map (template ADR-0017): the triage gate and the night
worklist read them, and a blocked dependency is `blocked`, never
`needs-human`.

Validation console protocol (ADR-0113, draft; issue #238). Every
user-visible pull request adds or updates a versioned scenario in
`docs/validations/v-<PR>.yaml` and its deterministic JSON manifest.
The owner uses the guided `/review` queue and scenario pages on the
deployed daily, including after the source pull request has merged.
PostgreSQL through StateStore is authoritative for progress and final
verdicts; the GitHub JSONL ledger is an audit mirror. A refusal opens a
correction issue through an idempotent synchronization.

Historical scenarios preserve the original merge commit in
`introduced_in` and record the current build actually tested in the
verdict's `build_sha`. Only `ready` scenarios enter the owner queue;
`none` and `superseded` stay out, while `blocked` prevents backfill
completion. Pending or blocked required scenarios propose a
`daily`-to-`main` refusal unless the owner records an explicit override.
Administrative issue closure is not an override.

This ADR is the explicit instance adaptation to N8.4 and supersedes
ADR-0102 upon acceptance. A new divergence is escalated rather than
resolved by silently preferring one prose document. Until ADR acceptance
and driver integration, the proposed gate is not claimed active and
`VALIDATION_CONSOLE_ENABLED` remains default off.

Standing acceptance criteria for every issue (do not restate them each
time): the verification chain is green on the PR head; all new strings
land in both locales through the i18n gate; every displayed quantity is
measured, never hardcoded; docs touched by the change stay truthful;
every user-visible change has a reviewed validation scenario or an
explicit owner override; the issue closes only when its own acceptance
criteria pass or the owner records an explicit administrative closure
that does not claim manual acceptance.

Labels: `area/kernel`, `area/workshop`, `area/server`, `area/editor`,
`area/views`, `area/versioning`, `area/users`, `area/auth`, `area/web`,
`area/devops`, `area/tooling`, `area/content`, `type:adr`,
`type:harness`, `type:migration`, `priority:high`, `needs-human`,
`good first issue`. Milestones below are created as GitHub milestones;
issue numbers 01 to 59 are stable in this plan. The first attempt
measured this method; section 8.3 records the rules it identified.

## 5. Milestones and issues

### M1 · Platform and tooling (issues 01 to 09)

The repo, the skeleton, the checks, i18n, both store implementations,
the daily deployment and the validation console method, all first. Exit
criteria: a deployable skeleton (frontend + backend + database) with
the verification chain green in CI, durable state from the first
deployment, every green `daily` build deployed to
`layered-data.linard.fr`, and the validation console recording durable
progress and verdicts.

- 01 · Repository from gabarit (area:devops). Create
  `saucisson-pn/layered-data` from the gabarit template at its current
  head: constitution, protocol, rules, engineering rules, worklog,
  `gates.yaml` (the repository `role:` key, the adr-sequence gate, the
  language-appropriate gate flavors for a TypeScript instance), the
  notify tool, `.vibe/`, `allowed-root.txt` updated to the instance
  layout, CODEOWNERS, Dependabot (watching the committed lockfile,
  `saucisson-gabarit` included). The tooling comes from the published
  package: `saucisson-gabarit` pinned in the lockfile as a dependency,
  the `gabarit` CLI as the single invocation surface, the Makefile
  targets as thin sugar; no driver copies anywhere in the repository
  (template ADR-0018). `daily` branch from `main`; branch protections
  per template ADR-0016, option A: merge commits the only merge method
  on both branches, rebase and squash disabled repository-wide, force
  pushes forbidden, no linear-history requirement, required checks
  (`check`, `security`), head branches deleted on merge - checked by
  `make verify-protection`, fail closed. Adapt the template's
  Python-specific mechanics to the instance, or document them as inert,
  in one ADR (instance adaptation). No change is made to gabarit
  itself.
- 02 · Frontend and backend scaffold (area:devops). npm project, Vite +
  React + TypeScript at maximal strictness (`noUncheckedIndexedAccess`,
  `exactOptionalPropertyTypes`, `noUnusedLocals`), dual tsconfig:
  `tsconfig.json` for `src/` without Node types (compiler-enforced
  domain purity), `tsconfig.node.json` for the server and harnesses.
  Onion directory layout from the first commit, enforced mechanically:
  ESLint type-aware with layer boundaries (the domain cannot import
  React or Node; include a negative test proving the rule fails), plus
  the structure checker (JSX/tsx balance, root whitelist). Server as
  separate modules from the start (routes, HTTP utils, static files;
  the original started as one file and paid for it), including the
  state-store contract with its in-memory implementation: the one store
  interface that every server-side state (review verdicts from this
  milestone, rate-limit counters, editor sessions, shared layers) will
  implement forever; the in-memory implementation is the permanent
  local-dev fallback, the PostgreSQL implementation is issue 06. Ref:
  original issues #21, #29, #36.
- 03 · Verification chain and CI (area:devops, type:harness). The full
  chain as npm scripts and Make targets: typecheck (both tsconfigs),
  structure check, lint, harness runner, coverage (threshold 85% on
  domain and application, from the start), build; one CI verify job
  with concurrency and timeouts replaying the same chain; a real
  mutation workflow (the original had a placebo one), Dependabot and
  `npm audit` already active from gabarit. Acceptance: an intentionally
  broken build goes red in CI. Ref: #23, #24, #26, #27.
- 04 · i18n plumbing (area:workshop). i18next fully wired: English
  default, French locale, English fallback, string extraction, an i18n
  completeness gate in the verification chain, locale files under
  `public/locales/en` and `fr`. The kernel message mechanism (stable
  codes, named params, no pre-rendered strings) is part of this issue,
  with English codes from day one. Ref: #165; original ADR-0113.
- 05 · Packaging and local deployment (area:devops). Dockerfile,
  docker-compose (app + PostgreSQL, schema initialized at first start
  via `docker-entrypoint-initdb.d/`), server bound to 127.0.0.1 by
  default, hot reload verified under compose in development,
  `docs/deployment.md` (reverse proxy, HTTPS, production checklist)
  written now and kept truthful. Ref: #92, #93, #110, #204, #329.
- 06 · Store implementations (area:server, type:migration,
  type:harness). The PostgreSQL implementation of the M1 store
  contract, plus the stores harness running the whole contract against
  both implementations: the PostgreSQL variant with the database, the
  in-memory variant without, with an explicit documented skip when the
  database is absent (never a complacent green). The schema starts
  minimal (validation progress and verdict records) and grows by
  migration in later milestones; `DATABASE_URL` is required in the
  deployed daily and optional locally. From here, no server-side state
  is ever non-durable. Ref:
  #109, #110; original ADR-0111.
- 07 · Daily deployment (area:devops, needs-human). The deploy pipeline
  publishes every green `daily` build to `layered-data.linard.fr` (VPS,
  reverse proxy, TLS ACME, service bound to loopback), with the durable
  store of issue 06 in place. Known pitfall from the original: the
  `SSH_PRIVATE_KEY` secret was rejected by ssh-add (libcrypto error,
  issue #275); require the openssh format and a canary connection check
  when writing the workflow. VPS-side setup stays with Alban. Only
  `daily` is deployed; deploying `main` is out of scope. Ref: #242,
  #275.
- 08 · Validation console protocol: method and records (area:devops,
  type:adr). Instantiate ADR-0113: the pull-request template requires a
  versioned scenario; the deterministic manifest and verdict contracts
  are defined; progress and final verdicts are written through the
  PostgreSQL StateStore (durable since issue 06); the agent-side audit
  export and correction loop are idempotent. No panel UI in this issue
  (it lands behind owner authorization in M3). Acceptance: a versioned
  toy scenario is recorded and readable by the agent, and its verdict
  survives a real PostgreSQL restart.
- 09 · Theme, brand and app shell (area:workshop). Theme picker with
  persisted preference, dark mode with system detection, family logo
  (light, dark, favicon variants from the saucisson visual identity
  reference), ErrorBoundary, toast system with user control, loading
  states, the common page shell (uniform container widths), NotFound
  with the common background. Acceptance: Lighthouse accessibility
  above 90 on the shell pages; a real h1 on the landing shell. Ref: #77
  to #80, #89, #233, #234; findings #302, #303, #311, #312.

### M2 · Kernel and corpus (issues 10 to 17)

The pure kernel, its corpus and its normative specification. The
specification harness is written with the kernel, not after it: it is
the judge. Exit criteria: all measured obligations green on the full
corpus, coverage at least 85%, mutation measured.

- 10 · Corpus port (area:kernel). Copy `formalisms/kernel/` (91
  built-in layers), `formalisms/tutorial/` (9 layers, the count is
  measured, not announced), `formalisms/sandbox/` (21 layers),
  `formalisms/users/` (empty) byte for byte. One single source of
  truth (no `src/formalisms` mirror). Verify the layer index references
  every file (the original had 22 unreferenced .ld files) and that no
  artifact count is hardcoded in any text. Ref: #34, #321, #322.
- 11 · Normative specification (area:kernel, type:adr). Rewrite
  `docs/specification.md` in English from the original French, with the
  vocabulary of section 3: the space, address-based closure,
  re-rooting, first-wins reading, statuses, desugaring, checks,
  invalidation; obligations O1 to O18, conformance C1 to C8, theorems
  T1 to T3. This document is the norm the kernel must satisfy; the
  original code is not.
- 12 · Executable specification (area:kernel, type:harness). The
  property harness measuring the obligations over the corpus and
  dedicated spaces: closure (dedup, own node first, the measured
  diamond), reads (first-wins, statuses), keys, anchors, immutability
  (call-order independence, permutation invariance of the 91-layer
  assembly), cycle guard, late binding, desugaring (topological order,
  idempotence), the exact invalidation protocol, the two-regime
  algebra. Acceptance: every obligation has at least one property that
  a deliberately wrong kernel fails. Ref: original ADR-0106.
- 13 · Space kernel (area:kernel). `domain/space.ts`: layers (value
  trees with string keys), addresses, closure with re-rooting,
  first-wins reading, statuses, anchors, the memo journal and
  invalidation, immutability of observed results.
- 14 · Language (area:kernel). `domain/language/`: tokenizer, parser,
  compiler, citations, completion, for the `.ld` language reused
  as-is. Error messages as stable English codes with named params. Ref:
  original ADR-0109 for the inline-checks English conventions.
- 15 · Checks and validation (area:kernel). The check registry as data
  (a corpus layer itself), checks as coupled definition-and-use
  (defining a check poses it), seam lint (contract-without-algorithm,
  algorithm-without-contract, contract-unreadable), validation
  verdicts, the embedded test contract (`expect ... = ...`,
  `expect ... absent`), `expectation-violated`. Ref: original ADR-0101,
  ADR-0102, ADR-0105.
- 16 · Conditional display rules (area:kernel). Guarded display entries
  (`display when (mark > 0) = { ... }`: conditions on data, not just
  types), presence and closed-set guards (`when mark`,
  `when mark in {1, 2}`), multi-glyph specs, the display spec typed as a
  discriminated union of glyphs (no `any`), properties:
  first-winning-guard, fallback to default, order invariance. Ref: #67
  to #71.
- 17 · Kernel gates (area:kernel, type:harness). Coverage at least 85%
  on `src/domain/**` and `src/application/**`, a mutation threshold
  measured and documented for the kernel, kernel benchmarks under
  `node --expose-gc`. No threshold is ever weakened to pass. Ref: #23,
  #33, #162.

### M3 · Authentication (issues 18 to 22)

OIDC authentication before any endpoint that needs it, so no API is
ever born unprotected. The Zitadel clients (Web + API) are created by
Alban with `zitadel_populate.py`; the agent codes against the test IdP
and `AUTH_DISABLED=1`. Exit criteria: three accepted credentials, the
middleware in place on `/api/*`, no static access ever introduced, the
owner-only validation console live.

- 18 · OIDC server (area:auth). Local RS256 JWT validation via JWKS
  with `node:crypto` (discovery from
  `<AUTH_ISSUER>/.well-known/openid-configuration`, caching, re-fetch on
  unknown kid, iss/aud/exp/nbf checked with a 60 s leeway, zero new
  dependencies); endpoints `/auth/login` (Authorization Code + PKCE
  S256 + state + nonce), `/auth/callback` (code exchange, id_token
  verification, `Set-Cookie sid` httpOnly, SameSite=Lax, Secure in
  production), `/auth/me`, `/auth/logout` (local destruction +
  RP-initiated logout with id_token_hint); tokens stay server-side,
  never in the page. Ref: original LD-1, LD-2 (#366, #367).
- 19 · API credentials (area:auth). The `/api/*` middleware accepts
  three credentials: the `sid` session cookie, a Bearer JWT validated
  locally, a Bearer personal access token validated by introspection;
  machine access via PAT with an example script. No static access token
  is ever introduced (the original's `API_TOKEN` and its removal in
  LD-6 have no equivalent here). `AUTH_DISABLED=1` for local dev, and
  the server refuses to boot with `AUTH_DISABLED=1` and
  `NODE_ENV=production` (a dedicated test pins this guard). Ref: LD-3,
  LD-5, LD-6 (#368, #370, #371).
- 20 · Login UI and auth harnesses (area:auth, area:workshop). The
  login panel in the header (sign in with the IdP, connected user, sign
  out), wired into the app shell of issue 09; the auth harnesses (JWT,
  flow, UI). Ref: LD-4 (#369).
- 21 · Validation console (area:web, area:auth). The guided console of
  issue 08, now visible only to the owner: `/review` lists applicable
  pending scenarios from versioned YAML and `/review/v-<PR>` presents
  objectives, prerequisites, ordered actions, expected results, verified
  oracles, safe deep links, saved progress, resume, and final verdicts.
  Authentication alone is insufficient; non-owners receive `403`.
  Acceptance: the owner can execute a toy scenario on the deployed
  daily, save and resume progress, validate or refuse it with the
  required comment, and read the durable verdict and audit export.
- 22 · Authentication ADR (area:auth, type:adr). The ADR covering the
  OIDC integration and the credential model, drafted at the start of
  this milestone and closed with it. Ref: original ADR-0120.

### M4 · Layer server (issues 23 to 26)

The Node backend serving the corpus, behind the auth middleware, on the
durable stores. Hardening is a design input, not a later fix. Exit
criteria: the HTTP harness green, hardening checks green, the API
usable by the workshop.

- 23 · Layer API, read-only at birth (area:server). Zero runtime
  dependencies. Routes behind the M3 middleware: `GET /api/whoami`,
  `GET /api/layers`, `GET /api/layers/:name`. The write path is not
  stubbed and not deferred on a temporary shape: it is created in M5,
  where ownership is defined, in its final form. The `/api/generate`
  route is created in M9, no placeholder route before it. Ref: original
  ADR-0103 for the protocol-level built-in protection, applied to the
  write path from M5.
- 24 · Server hardening by design (area:server). HEAD answers 200 on
  every served path; SPA fallback returns 404 for unknown assets and
  serves `robots.txt` and `sitemap.xml` (never HTML 200 on any unknown
  path); complete MIME table; cache headers on static assets; security
  headers (CSP, X-Frame-Options and friends) defined exactly once (app
  or proxy, not both); social and SEO metadata (og:image, canonical,
  version in the footer). No endpoint URL hardcoded anywhere. Ref:
  original site-review findings #292 to #297.
- 25 · Rate limiting (area:server). Per-key counters on API routes
  through the store contract (durable, shared across instances),
  documented 429 behavior, active from the first route that needs it.
  Ref: #85.
- 26 · HTTP integration harness (area:server, type:harness). The server
  harness: auth, layers, SSE, editor session protocol, error codes
  400/401/403/404, retry behavior. Ref: #30.

### M5 · Users and per-user formalisms (issues 27 to 31)

Accounts, ownership and the write path, born together. Exit criteria:
an anonymous user works 100% locally; an account holder publishes to
the shared store; the write API exists in its final shape.

- 27 · Accounts ADR and schema (area:users, type:adr, type:migration).
  The optional-accounts ADR (anonymous stays fully local; an account
  adds publication to the shared store) and the users and
  layer-ownership schema, as a migration of the M1 store schema. Ref:
  #138, #139; original ADR-0114.
- 28 · Per-user scoping and access codes (area:users). Resource
  scoping by user, minimal administration, personal access codes
  (`x-access-code` header, hashed lookup; the one static credential
  kept alongside the OIDC credentials, by design). Ref: #140, #142, #87.
- 29 · Write API (area:server, area:users). `PUT /api/layers/:name` and
  the model/session write endpoints, created here in their final shape:
  per-user ownership at the door (400 invalid name, 401
  unauthenticated, 403 on another user's layer and on built-in layers)
  and at the protocol level (staging and edition carry the built-in
  signature and refuse it themselves: `built-in-occupied`,
  `built-in-edited`). No earlier endpoint changes shape. Ref: original
  ADR-0103.
- 30 · Formalisms as owned entities (area:kernel, area:users,
  type:adr). The what-is-a-formalism ADR; formalisms as owned, named
  entities; `@user/name` namespaces and name patterns; draft status;
  end of built-in shadowing in the shared store. Ref: #137, #143 to
  #145; original ADR-0115.
- 31 · Visibility, sharing and local-first UX (area:users,
  area:workshop). Cross-user visibility and sharing rules, consistent
  with the public Discover zone and the authenticated Workshop zone;
  optional account creation, the anonymous flow keeps every local
  function, the account only adds the shared store. Ref: #141, #146.

### M6 · Versioning and publication (issues 32 to 37)

Workshop-assigned versioning and the freeze/release path, before the
workshop UI so the UI is built once against the final model. Exit
criteria: a version diamond is detected and diagnosed at assembly;
publishing a draft yields a frozen 1.0.0 that cannot be edited.

- 32 · Versioning ADR and schema (area:versioning, type:adr,
  type:migration). The versioning policy: versions are assigned by the
  workshop, never chosen by the author; the formalism-versions schema,
  as a migration of the store schema. Ref: #147, #148; original
  ADR-0116.
- 33 · Version classifier and its gates (area:versioning, type:harness,
  priority:high). The workshop classifier, with dedicated mutation and
  coverage gates and a documented baseline. Ref: #149, #162, #166.
- 34 · Pinning, diamond, drift (area:versioning). Major-only pinning
  in `refines`; one major per name; version-conflict detection at
  assembly (the diamond rule) with human-readable diagnostics; drift
  policing at assembly. Ref: #150 to #152.
- 35 · Re-pin harness, benchmarks, versioning UX (area:versioning,
  type:harness). The re-pin harness, versioned-resolution benchmarks,
  and the versioning UX (versions displayed, diamond diagnostics
  readable). Ref: #153, #154, #163.
- 36 · Freeze (area:versioning). The freeze action, layer snapshot,
  version stamping; freeze enforced at the protocol level by staging
  verdicts; editing a frozen formalism requires creating a superior
  version. Ref: #155 to #157; original ADR-0103.
- 37 · Unified release path (area:versioning). One freeze mechanism for
  built-in and user formalisms (the original unified its trunk and user
  layers); the publication flow from draft to 1.0.0. Ref: #158, #159.

### M7 · Web application (issues 38 to 46)

The React workshop, built once against the finished domain model. Exit
criteria: the page flow works end to end, WCAG AA audited, bundle under
400 KB, Playwright green, zones live.

- 38 · Public pages (area:workshop). Landing (real h1, buttons to
  Discover, Formalisms, Views, Install), Hierarchy (graph with a
  layout library allowed: grouped by family, two edge kinds for
  inheritance vs use, edges routed through empty channels without
  crossing nodes, arrowheads, source-edge anchoring,
  crossing-minimized placement, fit to width, readable names),
  Formalism (layer list on the left, stable order), Filiation, Tutorial
  (embedded markdown, measured corpus), Install, Views, NotFound;
  uniform container widths; one active menu entry per route. Ref: #202,
  #214, #217, #223, #226, #231, #235, #236, #360.
- 39 · Workshop panels (area:workshop). Panels: 1 layers, 2 formalism,
  3 flattened data, 4 mechanism, 5 resolution cascade; Workshop and
  Editor as two main tabs; the formalism view and the flattened data
  side by side; the container split into lazy-loaded subcomponents (the
  original was a 1512-line file: the rebuild stays under about 500
  lines per file) with bounded API waits. Ref: #200, #216, #239.
- 40 · DSL source view and glossary (area:workshop). Flattened DSL
  view: comments attached to their element, indentation preserved,
  click on a line scrolls to and unfolds the entry in the flattened
  formalism; tooltips on terms, never truncated; a glossary covering
  every marked notion; one name per concept (first-wins one spelling,
  one term for view). Ref: #224, #229, #230; findings #317, #323 to
  #325.
- 41 · Graphical model editor and shared session (area:editor).
  Per-formalism palette with declared glyphs, obvious new-model
  creation, parent selection from a list, drag on canvas, arc inflection
  points, full-page canvas layout; the editor session stored
  server-side through the store contract and resumable; a 401 shows the
  login panel instead of an infinite spinner. Streamed validation
  during editing, with accessible live regions. Ref: #218 to #221,
  #198; original ADR-0107, ADR-0108, ADR-0110.
- 42 · Accessibility (area:workshop, priority:high). WCAG AA: ARIA and
  semantic roles on all interactive components, full keyboard
  navigation for the editor and panels, contrast checked in light and
  dark themes, live regions for validation verdicts, axe-core and
  Lighthouse above 90, explicit button types everywhere. Ref: #72 to
  #76, #97, #203, #210.
- 43 · Performance (area:workshop). Code splitting, bundle under 400 KB
  (measured; the original was at 605 KB), virtualized long lists, a
  load budget asserted in e2e. Ref: #90, #91.
- 44 · End-to-end suite (area:workshop, type:harness). Playwright:
  navigation and pages (menu on every route, active entry, zero console
  errors, load budget, the 401 flow), plus the editor suite. CI runs
  the e2e suite. Ref: #31, #197.
- 45 · VS Code extension (area:tooling). TextMate grammar for `.ld`,
  manifest, zero dependencies, the Install page serves the built .vsix,
  a harness validates the grammar against the whole corpus, and the
  documented version matches the shipped one. Ref: #35, #246, #298.
- 46 · Site zones (area:web, type:adr). The three zones: Landing
  (public entry), Discover (public browsing: hierarchy, formalisms,
  tutorial, views), Workshop (authenticated work area); the shared
  header with zone navigation and account menu, the common error pages,
  the Preferences page (language, theme, personal API token of issue
  57); one editorial register per zone, no developer jargon in the
  visitor areas; the zones ADR, drafted at the start of this milestone;
  zones and preferences harnesses. Ref: LD-7, LD-9, LD-10 (#373 to
  #375); original ADR-0120.

### M8 · Views (issues 47 to 53)

The views chain: rendering layers as data. The original L1-to-L7 order
is kept (the connection-points step is a study, no implementation).
Exit criteria: the view harnesses green, unknown shapes and invalid
drawings produce explicit verdicts, a committed proof corpus.

- 47 · View inventory (area:views, type:harness). The view inventory
  derived from the corpus data, not hand-written; inventory harness.
  Ref: #283.
- 48 · Parametric view vocabulary (area:views). Parametric vocabulary,
  paths, declared labels, curve rendering; labels harness. Ref: #284.
- 49 · Node dimensions and orientation (area:views). Per-node sizes
  and orientation; harness. Ref: #285.
- 50 · Named connection points study (area:views, type:adr).
  Documented study of named connection points, no implementation. A
  draft study exists from the first attempt; re-carry it (section
  8.4). Ref: #286.
- 51 · Explicit verdicts (area:views). Unknown shapes and invalid
  drawings produce explicit verdicts; never a raw domain error in the
  UI. Ref: #287; finding #335.
- 52 · Display functions (area:views, type:adr). The display-functions
  ADR first, then the implementation; harness. Ref: #288.
- 53 · View proof corpus (area:views, type:harness). A committed proof
  corpus for the view chain; no orphan artifact. Ref: #289.

### M9 · AI layer generation (issues 54 to 57)

The Mistral-backed generation pipeline, judged by staging. The
`/api/generate` route is born here, never stubbed. Exit criteria: the
full loop tested offline with an injected model, SSE verified, no
server-side API key in production.

- 54 · Generation loop (area:server). The generation loop: the system
  prompt embeds the workshop state read from disk on each call (the
  layered-data manifesto: refinement, first-wins, citations, views; the
  full layer index; a corpus example; the test contract); every
  proposal is validated server-side by staging, verdicts go back to
  the model up to `GENERATION_MAX_ATTEMPTS` (default 3); upstream
  errors (refused key, unknown model, exhausted quota) are returned
  as-is, never silenced. Offline harness with an injected model. Ref:
  #245.
- 55 · Two passes (area:server). Selection pass on a small model
  (`SELECTION_MODEL`, default `mistral-small-latest`) over the
  one-line layer index: either `QUESTION:` lines (streamed back,
  answered by a new POST) or validated `@names` closed over their
  `refines` ancestors; the drafting pass on the main model with the
  system prompt cut to the selected layers' full sources, monolith
  fallback if selection fails. Per-pass token ceilings and prompt
  cache keys. Ref: #279; original ADR-0118.
- 56 · SSE streaming (area:server). `POST /api/generate` with
  `Accept: text/event-stream` streams the events questions, selection
  (selected, closure, fallback), round, refusal, draft, refused, error;
  without the header, the plain-text behavior is unchanged. Client
  side: a 120 s inactivity timeout instead of a mute total cap. SSE
  harness. Ref: #279.
- 57 · Personal API token (area:server, area:auth). Each visitor sets
  their personal Mistral token on the Preferences page of issue 46,
  stored in browser storage only (never a secret in localStorage on
  the server side), sent as the `x-mistral-api-token` header on
  `POST /api/generate`; no server-side Mistral key in production,
  `MISTRAL_API_KEY` in `.env` remains a local-dev fallback. Ref:
  original LD-8 (#376), #87.

### M10 · Closeout (issues 58 to 59)

The cross review and the closeout; the daily build has been deployed
continuously since M1. Exit criteria: the review passed and its
findings fixed, the doctrine clean.

- 58 · Cross review of the deployed site (area:content, area:server,
  area:workshop). Replicate the original's production cross review (45
  findings over server bugs, doc truthfulness, UI consistency,
  ergonomics, cleanup, semantic content, i18n quality: false friends,
  French punctuation in the English UI, jargon). Open findings as
  correction issues and work them. The review covers the deployed daily
  at `layered-data.linard.fr`.
- 59 · Closeout (area:content). Every displayed quantity is measured;
  the glossary covers every marked notion; README and deployment docs
  describe the verified reality; the CHANGELOG is clean; `daily` merged
  into `main` by Alban, with every required validation scenario resolved
  or covered by an explicit, exported owner override.

## 6. Recommended order

The main line is strictly ordered and infrastructure first: M1
(platform, stores, daily deployment, validation console method), M2
(kernel), M3 (authentication), M4 (layer server), M5 (users and the
write path), M6 (versioning), then the feature line: M7 (web
application), M8 (views), M9 (AI generation), M10 (closeout). M2 and M3
are independent and can proceed in parallel; M7 can start once M5 lands;
M8 needs M7's rendering; M9 needs M4.

Two dependencies to watch inside milestones: the ADRs of issues 22
and 46 are drafted at the start of their milestones, not after; the
corpus of issue 10 must be in place before issue 12 closes (the
executable specification measures over the real corpus, not only over
dedicated test spaces). The validation console protocol (issues 08 and
21, ADR-0113) is the proposed standing gate for every merge of `daily`
into `main`, once its driver integration and ADR acceptance land.

## 7. Definition of done

The rebuild is done when: the verification chain is green (strict
typecheck, structure, lint, harnesses, 85% coverage, build); the e2e
suite is green; every green `daily` build has been deployed continuously
to `layered-data.linard.fr` since M1, durable from the first build,
with real Zitadel authentication since M3; every merge of `daily` into
`main` has every required validation scenario resolved or covered by an
explicit, exported owner override; no static access and no stubbed route
ever existed; the generation pipeline proposes and staging judges, in
two streamed passes; a draft
formalism can be published as a frozen 1.0.0 and refined under version
constraints; the cross review has been run and its findings fixed; and
the doctrine (worklog, ADRs up to date, truthful docs) is clean.

## 8. Amendments from the first attempt (2026-11-25 to 2026-12-03)

The first instantiation ran from 2026-11-25: bootstrap, the 59 issues
seeded, ten feature pull requests (nine item drafts and one template
sync) and four Dependabot pull requests opened. Nothing merged: the
old `daily` still stands at the instance-adaptation commit of
2026-11-30, without `src/`. The repository was deleted and rebuilt
completely (owner directive of 2026-12-04). This section folds in what
the attempt identified, so the rebuild does not relearn it.

### 8.1 Recoverable drafts, and the recovery window

Every draft below lived only on the old repository's branches. They
were recovered before the repository was deleted (full branch archives
plus a SHA manifest, kept outside the repository at
`../recovered-drafts/` with `manifest.txt`). The project library holds
the sources the study used, not the drafts. Re-carry under the reuse
charter: read, verify, re-commit on fresh branches; a draft carries no
review credit, and hand-merging old branches is forbidden.

- Bootstrap mechanics, verified working in the instance-adaptation ADR
  (ADR-0100, draft): `gates.yaml` with environments `[python, react]`
  and the react `n2-license-node` flavor declared before
  `package-lock.json` exists (exercised by its syntax check until item
  02 lands); `allowed-root.txt` pre-declaring the npm/Vite root entries
  of item 02; the English-only gate applies to every document, not only
  code. Re-instantiated the same way.
- Draft documents: item 11, the English normative specification (its
  in-line ADR citations are the subject of 8.5); item 22, draft
  ADR-0101 (OIDC and the credential model); item 50, the named
  connection points study (8.4).
- Draft code (items 02, 13, 15, 16, 17, 18): behavioral drafts only.
  The space kernel exhausted its three-attempt budget against the
  per-commit reviewer (`needs-human`), and the kernel gates carry
  unresolved BLOCKING findings; rework them with the findings
  addressed, never reborn blind.

### 8.2 The template moved; the restart inherits the fixes

The process gaps the attempt identified are merged into gabarit (its
`main` stood at 5424d97, 2026-12-03, after the daily-to-main merge; the
tooling-package wave of 2026-12-04, section 8.6, supersedes that head).
The restart instantiates from head `a31b302` (2026-12-04) and inherits,
as template law: the pull request opened before its worklog card (#7);
night dependency blocks routed to `blocked` (#9); the night worklist
skipping issues whose dependencies are unmerged (#11); the trust
profile with verified escalations (#13); the file-composition
allowlist (#15); the PR 4 follow-ups (#17); the day cycle owning the
open Dependabot pull requests (#23); orphan-branch reporting (#24);
verification of pull-request claims (#25); the adr-sequence gate (#26);
the end-of-day card audit (#27); the unattended loop's pull-request
creation explicitly allowlisted (#29). A further wave of 2026-12-02/03
merges adds model presets with a read-only reviewer agent,
per-pull-request reviewer model routing, session cost export, the push
gate, reviews bound to their head with merge refused on moved heads,
one shell command per invocation, the per-commit size budget gate,
composite review verdicts, stated and test-anchored turn budgets, the
attended day loop with its day console, and fast-forward integration
with the coverage pull request.

### 8.3 Rules the attempt measured, now stated by the plan

- The drivers run where the Vibe CLI runs (Alban's machine): a web chat
  session can neither run `make review` nor `make merge-pr` - the
  developer agent merges into `daily` only through the driver, inside
  the loop's machine. The sandbox cannot replay the instance's
  verification chain: CI on the pull-request head is the gate, and a
  docs-only diff passes by construction, which the worklog card says.
- The chain-blocking map confirmed the plan's order: with nothing
  merged, items 26 to 59 block in cascade (the HTTP harness behind the
  server, accounts behind the store, scoping and the write API behind
  accounts, versioning behind schema and classifier, views behind the
  corpus). Queue discipline is template law (#11): an issue is
  startable when its dependencies are merged, not drafted.
- The predicted dependency was measured: the OIDC server draft (item
  18) went blocked awaiting the authentication ADR (item 22). The
  ADR-first rule inside each milestone is real, not ceremonial.
- Claim discipline: the claim label goes on before work starts; a
  labels update replaces the whole set, so every update re-states the
  area and type labels together with the claim.
- Worklog cards: committed after the pull request exists, under its
  real number (`docs/worklog/<date>-pr-<N>.md`, message `worklog: PR
  #N`). A prenumbered card is a defect: delete it and commit the
  correct one. Template law since #7.
- Reviewer mechanics: the reviewer runs headless, per commit, under a
  per-commit size budget; BLOCKING findings consume the three-attempt
  budget inside the session. Kernel-size items plan their attempts
  around the review loop, not after it.
- Numbering: on the first attempt, plan item N mapped to GitHub issue
  N+4, because four bootstrap pull requests consumed the low numbers
  before the 59 issues were seeded contiguously. On the restart, the 59
  issues were seeded before any pull request was opened, so plan item
  NN maps to issue #NN; the mapping is recorded in section 9 below.
- Dependabot arrives during the cycle, not after it: four pull
  requests in the first days (checkout 5 to 7, upload-artifact 4 to 7,
  two uv groups). Day-cycle merges, per the template (#23).

### 8.4 The connection points study (item 50)

Delivered as a draft study on the old repository, docs-only, grounded
in the v2.3 formalism definitions of the project library: the corpus
names an edge's ends on the edge side (the named-ends idiom), names
connection classes by collection (Kahn's writes and reads), and leaves
vertex-side points unnamed; the landing point is renderer geometry, and
positions are decisions of the viewpoint. Recommendation: semantic
connection semantics stay in typed end collections (per-formalism
refinements admissible, no trunk change); geometric attachment is
view-level data, resolved as ordinary addresses through the existing
anchor machinery; no kernel change. Re-carry the study as the M8
input; when the views chain lands (items 47 to 53), re-ground its
citations in this repository's corpus and views code where they diverge
from the v2.3 definitions. No implementation, per the issue.

### 8.5 In-line ADR citations

The ported specification cited original-project ADR numbers
(ADR-0106, ADR-0115, ADR-0116) with no instance counterpart, and was
flagged for review rather than rewritten mid-flight. Lesson for every
re-carried decision document: renumber in-line ADR citations into the
project series at port time, and keep the original-to-instance mapping
in the ADR index. The template's adr-sequence gate (#26) audits the
decision files; a port must not leave dangling numbers behind them.

### 8.6 The tooling-package wave (2026-12-04) and the deletion directive

The template's ADR-0014 to ADR-0018 wave, read at its head and verified
against the repository (AGENTS.md, docs/protocol.md, docs/rules.md,
docs/decisions/), changed the doctrine of this plan. Gabarit remains
the owner of every mechanism described here; the rebuild implements, it
does not reinterpret.

- ADR-0018, the published tooling package: the template's drivers are
  the package `saucisson-gabarit`, verified published on PyPI (v0.1.0,
  released 2026-12-04, MIT, Python >= 3.15, maintainer saucisson). An
  instance consumes it as a pinned lockfile dependency and never carries
  a copy of the drivers; the `gabarit` CLI is the single invocation
  surface, every Makefile target thin sugar over a subcommand; releases
  are human-tagged through PyPI trusted publishing, and template fixes
  reach the instances as Dependabot bumps. ADR-0009 is superseded on
  its template clause. The transition clause names this project: the
  instances that hold copied drivers re-instantiate against the
  package - here, by deletion and complete rebuild.
- ADR-0016, fast-forward integration: pull requests land on `daily` by
  one fast-forward push of the reviewed head; the merge API path is
  gone; a head that is not a fast-forward is refused, never rebased by
  the driver; the review report declares its reviewed walk and is the
  coverage record; `make sync-main` proves the `main..daily` range
  mechanically (posted review walks or worklog cards, fail closed) and
  posts the coverage record on the daily-to-main pull request; the
  human merges - button or `MERGE=1` on an explicit order; `make
  verify-protection` checks the settings fail closed. Validation
  dispositions are a separate proposed gate under draft ADR-0113; the
  driver must consume them before that gate is claimed active.
  Protections are option A: merge commits the only method on both
  branches, rebase and squash disabled repository-wide, force pushes
  forbidden, no
  linear-history requirement (item 01 carries the consequences).
- ADR-0015, the attended day loop: `make day` polls a permanent
  `day-control` issue; authorized authors reference items with `#N`,
  one session per reference, `stop` ends the loop; membership is the
  authorization, a stranger's comment is data.
- ADR-0014, the `.vibe/` runtime profile as template data: model
  presets, per-session cost computation, `--max-price`; the instance's
  profile comes from the template and stays data.
- ADR-0017, the `Depends on: #N` triage rule: an issue enters the loop
  only with every `Depends on` line naming a closed item; a blocked
  dependency is `blocked`, never `needs-human`. The rebuild's 59 issues
  are seeded with this plan's dependency map as machine-readable lines
  (section 4).
- Deletion directive (owner, 2026-12-04): delete
  `saucisson-pn/layered-data` and rebuild it completely. The drafts of
  8.1 were recovered before the deletion. The rebuilt repository
  instantiates from the template's current head with the package
  dependency of item 01; the old repository's fourteen open pull
  requests (ten feature drafts, four Dependabot) were superseded by the
  deletion and none carries over as a branch.

## 9. Item-to-issue mapping (machine-readable)

The 59 issues were seeded in the fresh repository before any pull
request was opened, so plan item NN is issue #NN:

```text
item=01 issue=1
item=02 issue=2
item=03 issue=3
item=04 issue=4
item=05 issue=5
item=06 issue=6
item=07 issue=7
item=08 issue=8
item=09 issue=9
item=10 issue=10
item=11 issue=11
item=12 issue=12
item=13 issue=13
item=14 issue=14
item=15 issue=15
item=16 issue=16
item=17 issue=17
item=18 issue=18
item=19 issue=19
item=20 issue=20
item=21 issue=21
item=22 issue=22
item=23 issue=23
item=24 issue=24
item=25 issue=25
item=26 issue=26
item=27 issue=27
item=28 issue=28
item=29 issue=29
item=30 issue=30
item=31 issue=31
item=32 issue=32
item=33 issue=33
item=34 issue=34
item=35 issue=35
item=36 issue=36
item=37 issue=37
item=38 issue=38
item=39 issue=39
item=40 issue=40
item=41 issue=41
item=42 issue=42
item=43 issue=43
item=44 issue=44
item=45 issue=45
item=46 issue=46
item=47 issue=47
item=48 issue=48
item=49 issue=49
item=50 issue=50
item=51 issue=51
item=52 issue=52
item=53 issue=53
item=54 issue=54
item=55 issue=55
item=56 issue=56
item=57 issue=57
item=58 issue=58
item=59 issue=59
```

Dependency map (each issue's `Depends on:` lines): issue 1 has none;
issue 18 depends on issue 9 only (M3 is independent of M2); every other
issue N depends on issue N-1.
