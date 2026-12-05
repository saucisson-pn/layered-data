## Summary

What changed and why, in plain sentences. One paragraph maximum - the
diff carries the rest.

## Issue closure

If this pull request resolves an issue, write `Closes #n` in the body
(e.g. `Closes #12`) so GitHub closes the issue automatically when the
pull request merges.

## Acceptance criteria mapping

| Criterion | Where it is satisfied | Evidence |
| ---------- | --------------------- | -------- |

## Proposed daily tests

The manual, non-automatable checks you want a human to verify on the
deployed daily before `daily` merges into `main` (visual rendering,
interaction feel, copy reading). One per line, each with its stable
identifier `pr-<this pull request number>-<n>` - that identifier is
the store key of the test's verdict record:

- pr-<n>-1: <one-line description of the manual check>
- pr-<n>-2: <one-line description of the manual check>

Purely internal work (no user-visible change) writes `none` here. The
review panel (issue 21) lists these as pending until a human accepts or
refuses each one through the state store; a refusal opens a correction
issue automatically before the next merge of `daily` into `main`.

## Testing evidence

The commands run and their actual results. Honesty rule: evidence you
did not run is stated as such, never implied.

- `make check` - result:

## Judgement calls

Every decision where two reasonable options existed, and which ADR or
issue comment decided it.

## Known limitations

What remains unhandled, and why that is acceptable.

## Checklist

- [ ] No constitutional file touched (or an ADR draft is included and
      labeled `needs-human`).
- [ ] No new dependency added.
- [ ] `Closes #n` present in the body when the pull request resolves an
      issue.
- [ ] Full `make check` run on this branch.
