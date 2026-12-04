# Bootstrap hotfix: pass the english-only and adr-sequence gates on the instantiation commit

- Date: 2026-12-04
- Type: hotfix
- Scope: `docs/rebuild-plan.md`, `docs/decisions/`
- Motive: the first CI run on the bootstrap commit failed the quality
  gate twice - `english-only` flagged the French old-name column of the
  rebuild plan's vocabulary table, and `adr-sequence` (role: instance)
  rejected the template's ADR files 0001-0018 carried over from the
  gabarit head.
- Evidence: `uv run gabarit english-only` and `uv run gabarit
  adr-sequence` failed on 6582432 (CI run 47343352764, job "quality
  gate"); after the fix, `make check` passes locally (33 pytest passed,
  coverage 95.11%, all gates green).
- Known limits: template ADR texts remain readable in
  `saucisson-pn/gabarit` and are referenced by number as template
  decisions; this instance keeps only its own series from 0100.
- Alternative: asking the template for an allowlist entry for the
  vocabulary table - rejected; quoting the old names in code spans is
  the gate's own mechanism for foreign terms.
