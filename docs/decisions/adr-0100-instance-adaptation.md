# ADR-0100: Instance adaptation — TypeScript product over the gabarit tooling

- Status: draft (date-opened: 2026-12-04; acceptance per ADR-0011)
- Date: 2026-12-04

## Context

`saucisson-pn/layered-data` is instantiated from `saucisson-pn/gabarit`
(plan item 01, `docs/rebuild-plan.md`). The template ships its
agent-facing machinery in Python: the `gabarit` drivers (review,
merge-pr, probe-merge, night, day, ...), published as the
`saucisson-gabarit` package (ADR-0018), plus the `tools/notify/` contact
channel, `pyproject.toml` + `uv.lock`, `.python-version`, the pre-commit
Python hooks and the python gate flavors. The instance's product, per
the rebuild plan, is TypeScript: a Vite + React front end and a
dependency-free Node server, scaffolded by issue 02. Gabarit itself is
never modified by an instance; the open question is which of the
template's Python-specific mechanics stay active, which are inert, and
which the instance replaces, recorded here once instead of being
rediscovered per issue.

## Options considered

1. Rewrite the drivers and notify tool in TypeScript now. Rejected:
   gabarit owns the shared mechanisms (review, worklog, merge driver,
   night loop) and the plan forbids changing gabarit; re-implementing
   them per instance duplicates the protocol and drifts from it.
2. Strip the Python tooling entirely. Rejected: the protocol drivers
   must run somewhere, and deleting them removes the merge criteria
   enforcement the constitution relies on.
3. Keep the gabarit tooling Python and active, consume the drivers as
   the pinned `saucisson-gabarit` package dependency (ADR-0018), declare
   the TypeScript environments in the gate manifest, and record the
   split here. Chosen.

## Decision

- The **agent tooling stays Python and active**: `tools/notify/`,
  `pyproject.toml`, `uv.lock`, `.python-version`, the pre-commit hooks,
  and the python gate flavors (`ruff-lint`, `ruff-format`,
  `mypy-strict`, `import-linter-onion`, `pytest-coverage-floor`,
  `pip-audit`, `n2-license`) keep guarding that tooling exactly as in
  the template. None of it is inert.
- The **drivers are a package dependency, never a copied directory**
  (ADR-0018): `saucisson-gabarit==0.1.0` is pinned in `pyproject.toml`
  and the committed `uv.lock`; the single invocation surface is
  `uv run gabarit <subcommand>`, with the Makefile targets as thin
  sugar. `tools/gabarit/` (the package source) does not exist in this
  repository; template fixes arrive as Dependabot bumps (ADR-0013).
- The **product is TypeScript**: `gates.yaml` carries
  `role: instance`, declares `environments: [python, react]` and
  activates the react flavor `n2-license-node` (ADR-0012). That gate
  binds to `package-lock.json`, which the npm scaffold of issue 02
  introduces; until then it is declared in the manifest and
  syntax-checked in CI, not silently absent. `allowed-root.txt`
  pre-declares the root entries that scaffold adds (`package.json`,
  `package-lock.json`, `tsconfig.json`, `tsconfig.node.json`,
  `vite.config.ts`, `eslint.config.js`) so the root-inventory gate stays
  green on the scaffold's first commit.
- **Dependabot** owns four graphs toward `daily`: `npm` (product),
  `uv` (agent tooling), `github-actions` (CI supply chain), per
  ADR-0013.
- **CODEOWNERS**: the human owner of this instance is `@saucisson`.
- Inert or deferred template mechanics, by design: the platform pin
  stays `pending` and `platform-pin-verify` disabled (ADR-0010 —
  `saucisson/platform` does not exist yet); the README sections about
  setting up or migrating a template repository and releasing the
  drivers package describe gabarit itself and are inert here; the
  template's `uv build` packages the notify tool only, the product is
  built by the npm chain of issues 02-03.
- `main` and `daily` carry the branch protections of ADR-0016 option A
  (merge commits the only merge method, rebase and squash disabled
  repository-wide, force pushes forbidden, no linear-history
  requirement, required `check` and `security` status checks, branch
  deleted on merge), and `daily` was created from `main` at
  instantiation.

## Consequences

- One repository, two ecosystems: `uv` for the agent tooling, `npm` for
  the product; `gates.yaml` remains the one-file answer to "which gate
  runs here".
- The python gates keep running in CI even though the product is not
  Python — a deliberate cost, the price of keeping the shared tooling
  under the same gates as in the template.
- Accepted ADRs of the template are frozen here; this ADR is the
  instance's first project ADR (0100) and flips to accepted only
  through ADR-0011.
