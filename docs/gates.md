# Gate catalog, flavors and shared data formats

This document specifies the gates an agent-led repository of this
family can run, their per-environment flavors, and the data
formats every flavor shares. Gate activation per repository lives
in `gates.yaml` at the root (ADR-0012): environments, enable
state, flavor, parameters. A disabled gate in `gates.yaml` must
carry its reason (and, outside the template's own bootstrap, an
ADR reference); this catalog lists disabled gates with their
reasons so silence never masquerades as green.

The environments are python, react and rust. An instance declares
any subset, and may declare several (a rust domain behind a react
front, for example). Flavors live under `tools/gates/<env>/`;
python gates run through the existing `scripts/` drivers unless a
reason exists to split them.

## Catalog

| Gate id | Flavor(s) | What it enforces |
| ------- | --------- | ---------------- |
| english-only | agnostic | G4: repository artifacts are English |
| ruff-lint | agnostic | Lint (python ecosystem, CI step) |
| ruff-format | agnostic | Format check (python ecosystem) |
| mypy-strict | python | Strict static typing of the package and tools |
| import-linter-onion | python | The onion import contract |
| pytest-coverage-floor | python | Tests pass, coverage floor met |
| gitleaks | agnostic | No secrets in history |
| pip-audit | python | Lockfile dependency audit (OSV) |
| n2-license | python | N2: dependency licenses are all allowed |
| n2-license-node | react | Same, from `package-lock.json` |
| platform-pin-verify | python | ADR-0010: blobs byte-match the registry pin |
| root-inventory | agnostic | ADR-0012: root equals `allowed-root.txt` |
| node-kernel-coverage-floor | react | Issue 21: per-area line-coverage floor over `src/domain/**` and `src/application/**` |
| node-kernel-mutation-threshold | react | Issue 21: kernel mutation score meets the documented threshold (periodic, ADR-0008 E6) |
| node-kernel-benchmarks | react | Issue 21: kernel micro-benchmarks run under `node --expose-gc` |

`n2-license-node` is the reference implementation of a non-python
flavor: zero dependency (`node tools/gates/react/n2_license.mjs`),
reads `package-lock.json` (lockfileVersion 2 or 3), normalizes
license expressions the way the registry does, compares against
`license-allowlist.txt`, and exits 1 naming the offenders.
`rust` flavors (cargo-audit, cargo-deny style) land with the first
rust instance, which owns their ADR (>= 0100).

## Kernel gates (issue 21)

Three react-flavor gates, all zero dependency, all reading their
parameters from `gates.yaml`:

- `node-kernel-coverage-floor` -
  `node tools/gates/react/kernel_coverage.mjs` runs the harness suite
  under `NODE_V8_COVERAGE` and computes per-line coverage from V8
  block coverage (a line is covered when the innermost range
  intersecting it has a nonzero count). The floor is 0.85 per area
  (`domain`, `application`). An area matching zero files reports
  `0 files matched` and passes - the floor binds from the first
  matched file, and the threshold is never weakened to pass. Wired
  into CI per pull request.
- `node-kernel-mutation-threshold` -
  `node tools/gates/react/kernel_mutate.mjs` applies single operator
  mutations (`===`, `!==`, `>=`, `<=`, `>`, `<`, `&&`, `||`) outside
  strings, comments and arrow functions (`=>` is never mutated - a
  syntax error must not count as a kill), re-runs the harness suite
  per mutant, and
  enforces the threshold 0.8 on killed/total. Periodic audit per
  ADR-0008 E6, run by `.github/workflows/kernel-mutation.yml`
  (weekly + manual), never per commit. Measured 2026-12-01 with the
  gate harness (`harnesses/gates/kernel_gates.test.mjs`): a fully
  pinned fixture kernel scores 100% (4/4 mutants killed), a
  happy-path-only fixture scores 50% (2/4) and fails the gate -
  the measurement that set the 0.8 threshold. The kernel itself is
  not on `daily` yet (issues 13-16 land it); the audit reports
  `0 files matched` until then and binds from the first kernel file.
- `node-kernel-benchmarks` -
  `node --expose-gc tools/gates/react/kernel_bench.mjs` times every
  exported function of every `src/domain/**/*.ts` module (gc before
  each measurement) and refuses to run without `--expose-gc`.

## Shared data formats

### license-allowlist.txt

Bare SPDX identifiers, one per line, sorted. Comment lines start
with `#`; blank lines are ignored. Every license-gate flavor
(python, node, later rust) consumes this same file, so the
admission judgment lives in one place per repository. When the
platform registry hosts a shared allowlist, the file becomes the
pin-synced copy (ADR-0010).

### platform-lock.txt

The instance's contract with the platform registry (ADR-0010).
Format:

    pin: <registry commit sha>
    <domain>: <space-separated globs the instance consumes>

One `pin` line, then one line per consumed domain. The verify gate
fetches the registry at `pin`, resolves the globs, and checks that
every blob the instance carries is byte-identical to the registry's
at that commit. A pin-sync pull request touches only this file,
`gates.yaml` and the blob manifest; it is the single auto-merge
class (ADR-0010).

### allowed-root.txt

Bare top-level names, one per line. Comment lines start with `#`.
The root-inventory gate compares the tracked top-level entries
against this list and fails on anything unknown (ADR-0012, with
the `*Zone.Identifier` gitignore rule keeping Windows
alternate-data-stream artifacts out entirely).

## Catalog duty

This catalog lists, verbatim from `gates.yaml`: every disabled gate
with its reason, and every enabled gate that did not run (with
why). This is a documentation obligation on the catalog, not a new
gate and not a report driver.

Instance state (ADR-0100): `n2-license-node` is enabled and binds to
`package-lock.json`, which the npm scaffold of issue 02 introduces;
until that lockfile exists the gate runs as its CI syntax check only,
and that is the whole reason it has not run yet. `platform-pin-verify`
stays disabled per ADR-0010.
