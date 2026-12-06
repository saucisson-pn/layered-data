# Deployment

Layered Data runs as one Node server process (API plus the built
frontend) in front of PostgreSQL. This document describes what exists
today and the intended production shape, and is kept truthful as
milestones land.

## Local deployment (docker compose)

Prerequisites: Docker with the compose plugin, and a `.env` (copy
`.env.example`) holding `POSTGRES_PASSWORD`.

```console
docker compose up --build
```

- `app`: built from `Dockerfile` - a multi-stage image (locked npm
  install, frontend build, then a runtime with only the dependency-free
  Node server, `dist/` and the package manifest, running as the
  unprivileged `node` user). It publishes `127.0.0.1:4173:4173`,
  loopback only, and ships a `HEALTHCHECK` on `/api/health`.
- `postgres`: `postgres:17-alpine` with a named data volume. The schema
  is initialized at first start from `docker/postgres/initdb/`, mounted
  at `/docker-entrypoint-initdb.d`; later milestones grow the schema by
  adding numbered files there, never by editing existing ones.

The server binds `127.0.0.1` by default (`HOST`/`PORT` overridable,
`server/models/settings.ts`). Note the two ports in play: local compose
publishes the app on `127.0.0.1:4173`, while the VPS reverse proxy
forwards to the app on `127.0.0.1:8791` (see the production shape
below). Inside a container the compose files set
`HOST=0.0.0.0` on purpose: published ports route through the container
interface, and the host-side mapping stays `127.0.0.1`, so the port is
reachable from the host only. Until the PostgreSQL store of issue 06
lands, the server serves from the in-memory store; compose already
passes `DATABASE_URL`, which becomes live with that implementation.

## Development with hot reload

```console
docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build
```

The override bind-mounts `src/`, `server/` and the npm/tsconfig/vite
config over the image copy and runs the Vite dev server (frontend HMR,
`127.0.0.1:5173`) next to the Node server under `node --watch`
(`127.0.0.1:4173`, Vite proxies `/api` to it). Edits reload without
rebuilding the image. Both ports publish on host loopback only.

## Production shape

Only the `daily` branch is deployed, continuously, to
`layered-data.linard.fr` (rebuild plan, section 2); the deployed site
is the daily build and deploying `main` is out of scope. The deploy
pipeline landed with issue #7 (`.github/workflows/deploy.yml`): canary
SSH check with the openssh-format `SSH_PRIVATE_KEY` secret, then pull
of the exact pushed SHA on the VPS (rule N3: SHA-pinned, never a
mutable alias), build, (re)start of the app container published on
`127.0.0.1:8791` only, and a public health check of `/api/health`.
Rollback: the previous app container is stopped, never removed.

On the VPS the shape is: a reverse proxy terminates TLS (HTTPS with
ACME certificates) and forwards to the app on `127.0.0.1:8791`. The app
publishes no port except loopback, so the proxy is the only listener
reachable off-host. VPS-side setup (reverse proxy, TLS, Zitadel) stays
with the operator, not with this repository.

### Production checklist

- [ ] Build the image from the reviewed `daily` head; a deployment is
      identified by the commit SHA it was built from, never by a
      mutable alias.
- [ ] Run with the host-facing bind on loopback: no published port
      besides the proxy forwarding to `127.0.0.1:8791`.
- [ ] `.env` holds `POSTGRES_PASSWORD` and, from issue 06, the
      production `DATABASE_URL`; no secret is ever committed (`.env` is
      git-ignored and `.dockerignore` keeps it out of image contexts).
- [ ] The container runs as the unprivileged `node` user, with the
      image `HEALTHCHECK` green and a restart policy set.
- [ ] TLS terminates at the proxy with ACME renewal; the app speaks
      plain HTTP on loopback.
- [ ] After deploy, verify: `GET /api/health` answers through the
      proxy and the frontend loads with no console errors.
