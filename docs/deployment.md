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

### Response headers and caching (issue 24)

The app server defines its security response headers exactly once, in
`server/infrastructure/http.ts`, and applies them to every response -
API JSON, static files and error payloads alike:

- `content-security-policy`: everything is served from the app's own
  origin (`default-src 'self'`, no `data:` sources, `object-src
  'none'`, `frame-ancestors 'none'`).
- `x-content-type-options: nosniff`,
  `referrer-policy: strict-origin-when-cross-origin`,
  `x-frame-options: DENY`.

The reverse proxy must not duplicate these headers; the one that
belongs to the proxy is HSTS, because TLS terminates there and the app
speaks plain HTTP on loopback.

Caching follows the build output's own shape: files under `/assets/`
are content-fingerprinted by Vite and served `public,
max-age=31536000, immutable`; every other response - `index.html` (the
SPA fallback included), `robots.txt`, `sitemap.xml` - is served
`no-cache`, so a deploy is picked up on the next request. The
`og-image.png` card is generated at build time into `dist/` by
`vite.config.ts` (no binary asset in the repository); `robots.txt` and
`sitemap.xml` live in `src/public/` and are copied by the build.

The server also answers `HEAD` on every served path like the `GET` it
describes, with headers and no body (a `HEAD` on a POST-only route
answers the truthful 405 with `allow: POST`), and never answers HTML
on an unknown asset-like path: a dot in the last path segment means a
truthful 404, so the SPA fallback stays document-only.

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
      plain HTTP on loopback, and the proxy adds HSTS without
      duplicating the app's security headers.
- [ ] After deploy, verify: `GET /api/health` answers through the
      proxy and the frontend loads with no console errors.
