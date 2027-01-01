## Summary

What changed and why, in plain sentences. One paragraph maximum - the
diff carries the rest.

## Issue closure

If this pull request resolves an issue and every acceptance criterion,
including the required validation disposition once the ADR-0113 gate is
active, is satisfied, write `Closes #n` in the body (e.g. `Closes #12`).
Do not use `Closes` for an
administrative closure: that requires an explicit owner record and must
not claim that manual acceptance passed.

## Acceptance criteria mapping

For user-visible behavior, link the versioned scenario file and its
`scenario_sha256`; this mapping does not replace that scenario.

| Criterion | Where it is satisfied | Evidence |
| ---------- | --------------------- | -------- |

## Validation scenario

Every user-visible change adds or updates
`docs/validations/v-<PR>.yaml` and its deterministic JSON manifest as
specified by draft ADR-0113 upon its acceptance. Link the scenario and its `scenario_sha256` in
the acceptance-criteria mapping; free-form test identifiers in this
body are not a validation scenario.

Purely internal work records a reviewed `disposition: none` with
justification, evidence links, and reviewer identity. `draft` and
`needs-human` scenarios are not owner-ready; `blocked` prevents
backfill completion. Historical scenarios preserve `introduced_in` and
are tested on the current build, whose `build_sha` is recorded in the
verdict.

## Testing evidence

The commands run and their actual results. Honesty rule: evidence you
did not run is stated as such, never implied.

- `make check` - result:
- `make check-node` - result:
- Real Playwright suite, including validation routes when changed -
  result:

## Judgement calls

Every decision where two reasonable options existed, and which ADR or
issue comment decided it.

## Known limitations

What remains unhandled, and why that is acceptable.

## Checklist

- [ ] No constitutional file touched without an approved escalation; a
      new draft ADR has its index entry and `needs-human` backing issue,
      and any wider instance adaptation names its owner-approved issue.
- [ ] No new dependency added.
- [ ] `Closes #n` is present only when every acceptance criterion and
      required validation disposition is satisfied; any administrative
      closure has an explicit owner record instead.
- [ ] When ADR-0113 is accepted and its schema gate is active, the
      required validation scenario and disposition are present, or an
      explicit owner override is linked.
- [ ] Full `make check` run on this branch.
