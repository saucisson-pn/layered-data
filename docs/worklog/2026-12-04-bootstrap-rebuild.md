# Bootstrap: delete and complete rebuild of saucisson-pn/layered-data

- Date: 2026-12-04
- Type: hotfix
- Scope: the whole repository (GitHub), plus the local bootstrap commit
  on `main`
- Motive: owner directive of 2026-12-04 (rebuild plan section 8.6): the
  first-attempt repository held copied drivers and fourteen superseded
  open pull requests; it was deleted and rebuilt completely from the
  gabarit template head, consuming the tooling as the published
  `saucisson-gabarit` package (template ADR-0018).
- Evidence: drafts recovered before deletion - full archives of branches
  `daily`, `feat/6`, `feat/15`, `feat/17`, `feat/19`, `feat/20`,
  `feat/21`, `feat/22`, `feat/26`, `feat/54` with a SHA manifest at
  `../recovered-drafts/manifest.txt` (1010 files, 8.6 MB); then
  `gh repo delete saucisson-pn/layered-data --yes` (exit 0, repo no
  longer resolvable); new repo created and instantiated from
  gabarit@`a31b302` (2026-12-04 head).
- Known limits: the recovered drafts carry no review credit and are
  re-committed only through fresh reviewed pull requests; the old
  repository's open PRs (#1-#4 Dependabot, #66-#76) are superseded and
  gone with the deletion; VPS-side setup, TLS, the Zitadel clients and
  `DISCORD_WEBHOOK_URL` remain with the human.
- Alternative: keeping the first-attempt repository and migrating it in
  place to the pinned package - rejected by the owner directive, which
  names this project for deletion and complete rebuild.
