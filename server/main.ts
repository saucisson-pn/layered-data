import { asLayerName } from "./../src/domain/identifiers.ts";
import { fileURLToPath } from "node:url";
import { CONSOLE_SINK, logEvent, setLogSink } from "./infrastructure/logger.ts";
import { createCorpusCatalog } from "./infrastructure/corpus.ts";
import { buildRouteTable } from "./infrastructure/routes/table.ts";
import { createAppServer } from "./infrastructure/server.ts";
import { createMemoryStore } from "./infrastructure/store/memory.ts";
import { createPostgresStore } from "./infrastructure/store/postgres.ts";
import { createJwksClient } from "./infrastructure/auth/jwks.ts";
import type { JwksClient } from "./infrastructure/auth/jwks.ts";
import { createOidcClient } from "./infrastructure/auth/oidc.ts";
import type { OidcClient } from "./infrastructure/auth/oidc.ts";
import { createSessionStore } from "./infrastructure/auth/sessions.ts";
import { createCredentialChecker } from "./infrastructure/auth/credentials.ts";
import { createRateLimiter } from "./services/rateLimit.ts";
import { stampBuiltinCorpus } from "./services/freeze.ts";
import { loadConfig } from "./models/settings.ts";

// Composition root and server entry point: builds the store, the auth
// stack (JWKS client, OIDC client, session store, credential checker -
// issue 18/19), registers the routes (the daily-review endpoints only
// when DAILY_REVIEW_ENABLED is on, issue 08), wires the node:http
// adapter and the console log sink, and listens on the configured
// loopback address. With AUTH_DISABLED=1 the IdP clients are not built
// at all. Resolving the default static root from import.meta.url is the
// platform access the pure models layer avoids. server/reviewSyncCli.ts
// is the second entry point, the agent-side verdict sync.
setLogSink(CONSOLE_SINK);
const DEFAULT_STATIC_ROOT = fileURLToPath(new URL("../dist/", import.meta.url));
const DEFAULT_CORPUS_ROOT = fileURLToPath(new URL("../formalisms/", import.meta.url));
const config = loadConfig({ env: process.env, defaults: { staticRoot: DEFAULT_STATIC_ROOT, corpusRoot: DEFAULT_CORPUS_ROOT } });
// Durable store when DATABASE_URL is set (required in production by
// loadConfig), in-memory fallback for local dev (issue 06).
const store =
  config.databaseUrl !== undefined
    ? await createPostgresStore({ databaseUrl: config.databaseUrl })
    : createMemoryStore();
const sessions = createSessionStore({ store, ttlSeconds: config.auth.sessionTtlSeconds });

// The IdP clients, built only when auth is enabled. loadConfig has
// already enforced that every field is present in that case, so the
// local narrowing below is sound.
let jwks: JwksClient | undefined;
let oidc: OidcClient | undefined;
if (!config.auth.disabled && config.auth.issuer !== undefined) {
  const { issuer, clientId, clientSecret, apiClientId, apiClientSecret } = config.auth;
  if (clientId !== undefined && clientSecret !== undefined && apiClientId !== undefined && apiClientSecret !== undefined) {
    jwks = createJwksClient({ issuer });
    oidc = createOidcClient({ jwks, clientId, clientSecret, apiClientId, apiClientSecret });
  }
}
const checker = createCredentialChecker({ config: config.auth, store, jwks, oidc, sessions });
// The boot-time snapshot of the built-in corpus (issue 23's catalog):
// the write door of issue 29 judges names against it - the built-in
// signature the staging protocol refuses to touch.
const corpus = createCorpusCatalog({ corpusRoot: config.corpusRoot });
// The kernel becomes a set of built-in frozen formalisms (issue 37,
// original #158): the boot stamps the corpus through the same freeze
// mechanism as a user formalism, so built-ins carry version records
// and certified fingerprints exactly like the user layers - one
// concept, one verdict family, one resolution. The stamp is
// idempotent: an unchanged corpus writes nothing, a changed one
// stamps the classifier's level.
const stampedBuiltins = await stampBuiltinCorpus({
  store,
  // Justification: the catalog serves built-in layers only; the mapping restates the catalog entry as the assembly's inline source.
  builtinLayerSources: corpus.listLayers().map((layer) => ({ name: asLayerName(layer.name), source: layer.source })),
  now: new Date().toISOString(),
  logger: (level, event, fields) => logEvent({ level, event, fields }),
});
if (stampedBuiltins.length > 0) {
  logEvent({
    level: "INFO",
    event: "corpus.stamped",
    fields: { stamped: stampedBuiltins.length },
  });
}
// The per-identity rate limiter over the same store as every other
// server-side state: durable and shared across instances (issue 25).
const rateLimiter = createRateLimiter({
  store,
  limit: config.rateLimit.limit,
  windowSeconds: config.rateLimit.windowSeconds,
});
const routes = buildRouteTable({
  dailyReviewEnabled: config.dailyReviewEnabled,
  auth: config.auth,
  checker,
  authRoutes: { jwks, oidc, sessions },
  corpus,
  rateLimiter,
});
const server = createAppServer({
  routes,
  context: { store },
  staticRoot: config.staticRoot,
});
server.listen(config.port, config.host, () => {
  logEvent({
    level: "INFO",
    event: "server.started",
    fields: { host: config.host, port: config.port, store: store.kind, auth: config.auth.disabled ? "disabled" : "enabled" },
  });
});
