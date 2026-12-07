# ADR-0103: OIDC authentication and the three-credential model

- Status: draft (date-opened: 2026-12-06; acceptance per ADR-0011)
- Date: 2026-12-06
- Reversal cost: medium. The auth stack is additive: removing it means
  deleting the `server/infrastructure/auth/` modules, the `/auth/*`
  routes and the `auth-sessions/` store namespace, and dropping the
  AUTH_* env vars. No schema migration is involved (the namespace is
  created lazily), and no endpoint was ever born unprotected - auth
  lands in M3 before any data endpoint beyond health/verdicts exists.

## Context

Rebuild plan milestone M3 (items 18-22): OIDC authentication before any
endpoint that needs it, so no API is ever born unprotected. The IdP is
the shared Zitadel instance on the VPS (`https://auth.linard.fr`,
managed in `saucisson-pn/infrastructure`), with a Web client (browser
login, Authorization Code + PKCE) and an API client (PAT introspection)
per project. Constraints from the engineering rules: zero new
dependencies (validation via `node:crypto`), secrets only in env/secret
stores (never logged, never in errors), truthful HTTP codes.

## Options considered

1. A session library or an auth SaaS SDK. Rejected: new dependencies are
   an escalation, and the credential model (three accepted credentials)
   is small enough to own.
2. Bearer-only (JWT access tokens in the page). Rejected: tokens in the
   page are exposed to XSS and to every fetch; the plan requires tokens
   to stay server-side.
3. Three credentials with local validation: the `sid` httpOnly session
   cookie for browsers, a Bearer JWT verified locally against the JWKS
   (discovery + cached keys + re-fetch on unknown kid, iss/aud/exp/nbf
   with a 60 s leeway), and a Bearer personal access token validated by
   introspection at the IdP. Chosen.

## Decision

- **OIDC flow** (issue 18): `/auth/login` redirects with code + PKCE
  S256 + state + nonce; `/auth/callback` exchanges the code, verifies
  the id_token (RS256 signature via JWKS, then claims incl. the nonce)
  and sets the `sid` cookie (httpOnly, SameSite=Lax, Secure in
  production); `/auth/me` reports the identity; `/auth/logout` destroys
  the session locally and redirects to the RP-initiated logout with
  `id_token_hint`. Sessions live in the `auth-sessions/` namespace of
  the StateStore, so they are durable on the deployed daily (issue 06)
  with a 24 h inactivity TTL.
- **Credential model** (issue 19): the `/api/*` middleware (health
  excepted, it is the deploy canary) accepts exactly the sid cookie, a
  Bearer JWT, or a Bearer PAT; anything else is a truthful 401. No
  static access token exists. A PAT identity binds to the introspected
  token owner (`sub`), not to the API client. `AUTH_DISABLED=1` is the
  local-dev bypass, and the server refuses to boot with
  `AUTH_DISABLED=1` and `NODE_ENV=production` (pinned by test).
- **Login-state hygiene**: the pending-login map behind `/auth/login`
  (unauthenticated) is bounded (`MAX_PENDING_LOGINS`, FIFO eviction) and
  entries expire after 10 minutes; the sid cookie value is an opaque
  256-bit random hex string, never a token.
- **Configuration**: all endpoint URLs are discovered from
  `AUTH_ISSUER` + `/.well-known/openid-configuration`; nothing is
  hardcoded. Client secrets come from env/secret stores only.
