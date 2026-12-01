# ADR-0101: Authentication — OIDC sign-in and the API credential model

- Status: draft (date-opened: 2026-12-01; acceptance per ADR-0011)
- Date: 2026-12-01
- Reversal cost: reversing this decision means re-opening the
  authentication milestone (issues #22-#25) and reworking the server
  middleware and the app shell header; writing the ADR today costs one
  file, so the admission test of ADR-0011 is met.

## Context

The product of this instance is a zero-dependency Node server plus a
React front end (ADR-0100), and it needs two kinds of access control:
human sign-in for the authenticated pages (the daily review panel of
issue 08, made visible in issue #25) and machine access to the
`/api/*` endpoints (issues #22-#25). The original project took these
decisions in its ADR-0120 and LD-1 to LD-6; this instance re-decides
them under its own constraints: the server adds no dependency (new
dependencies are on the escalation list), tokens must never reach the
page, and local development must work without an identity provider.

## Options considered

1. An OIDC SDK or a hosted authentication provider. Rejected: it adds a
   dependency to the zero-dependency server (escalation list, ADR-0100)
   and an external runtime the local server cannot guarantee.
2. A static API token in configuration (the original's `API_TOKEN`).
   Rejected: the original removed it in LD-6; a long-lived static
   secret is strictly worse than a short-lived session plus an
   introspected personal access token.
3. Local RS256 JWT validation with `node:crypto`, a server-side
   session, and a three-credential `/api/*` middleware. Chosen.

## Decision

- **Token validation** (issue #22): RS256 JWTs are validated locally
  with `node:crypto` only - zero new dependencies. The JWKS is
  discovered from `<AUTH_ISSUER>/.well-known/openid-configuration`,
  cached, and re-fetched on an unknown `kid`. `iss`, `aud`, `exp` and
  `nbf` are checked with a 60 s leeway.
- **Sign-in flow** (issue #22): `/auth/login` starts an Authorization
  Code flow with PKCE S256 plus `state` and `nonce`; `/auth/callback`
  exchanges the code, verifies the `id_token` and sets the `sid` cookie
  (`httpOnly`, `SameSite=Lax`, `Secure` in production); `/auth/me`
  returns the connected user; `/auth/logout` destroys the local session
  and supports RP-initiated logout with `id_token_hint`. Tokens stay
  server-side, never in the page.
- **API credentials** (issue #23): the `/api/*` middleware accepts
  exactly three credentials - the `sid` session cookie, a Bearer JWT
  validated locally, a Bearer personal access token validated by
  introspection. Machine access goes through a personal access token
  with an example script. No static access token is ever introduced.
- **Local development guard** (issue #23): `AUTH_DISABLED=1` disables
  authentication for local development, and the server refuses to boot
  with `AUTH_DISABLED=1` and `NODE_ENV=production`; a dedicated test
  pins that guard.
- **Login UI and review panel** (issues #24, #25): the header of the
  app shell of issue 09 carries the login panel (sign in with the IdP,
  connected user, sign out), and the review panel page is
  authenticated and hidden from visitors.

## Consequences

- The server keeps its zero-dependency property: all cryptography comes
  from `node:crypto`.
- Sessions are server-side and the cookie is `httpOnly`, so no token
  is readable from the page; `SameSite=Lax` mitigates cross-site
  session riding.
- `AUTH_DISABLED=1` is a development-only escape hatch, guarded against
  a production boot by a pinned test.
- Personal access tokens are validated by introspection, so revocation
  is immediate and the server stores no reusable PAT secret.
- Negative decision: no static access token exists in this instance.
  The enforcing gate is the `/api/*` middleware itself, which accepts
  only the three credentials above; a future reviewer should cite that
  middleware when ruling on the `respected-in-code` verdict of
  ADR-0011.
