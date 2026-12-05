# Deployment channels (ADR-0008 N3)

Deployment channels are an instance-level concern. The shared
pattern (protected branches, merge-as-deploy, two-channel split,
rollback expectations) has moved to the platform registry:
`saucisson/platform`, consumed per instance through its
`platform-lock.txt` under ADR-0010.

The template itself deploys nothing. An instance that reaches
production writes its deployment decision in its own ADR (>= 0100)
and takes the pattern from the registry at its pin, adapting only
the adaptation boundary.

Rule N3 of `docs/engineering-rules.md` still governs the shape
wherever it applies: a deployment is identified by the commit SHA
it was built from, never by a mutable alias anyone can bump
retroactively.

## Daily deployment pipeline (issue #7)

`.github/workflows/deploy.yml` publishes every push to `daily`
(which only happens through the reviewed merge driver, i.e. a green
build) to `layered-data.linard.fr`, plus manual `workflow_dispatch`.
Deploying `main` is out of scope.

Pipeline: canary SSH connection check with the openssh-format deploy
key (`SSH_PRIVATE_KEY` secret, `deploy` user; refs #242/#275), then
on the VPS: pull the exact pushed SHA into `/home/deploy/layered-data-pn/repo`
(the deploy account has no passwordless sudo, so the repo lives in its
home, not under `/srv`)
(N3: SHA-pinned, never a mutable alias), build `dist/` inside a
`node:24-alpine` container, (re)start the app container published on
`127.0.0.1:8791` only, then a health check of
`https://layered-data.linard.fr/api/health`. nginx on the VPS
terminates HTTPS and proxies `127.0.0.1:8791`; the VPS-side setup
(reverse proxy, TLS, Zitadel) stays with the human. Rollback: the
legacy app container is stopped, never removed - `docker start
repo-atelier-1` restores the previous deployment.
