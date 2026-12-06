import { fileURLToPath } from "node:url";
import { healthRouteHandler } from "./infrastructure/routes/health.ts";
import { CONSOLE_SINK, logEvent, setLogSink } from "./infrastructure/logger.ts";
import { createAppServer } from "./infrastructure/server.ts";
import { createMemoryStore } from "./infrastructure/store/memory.ts";
import { createPostgresStore } from "./infrastructure/store/postgres.ts";
import { loadConfig } from "./models/settings.ts";
import type { RouteHandler, RouteKey } from "./infrastructure/router.ts";

// Composition root and the only entry point: builds the store,
// registers the routes, wires the node:http adapter and the console log
// sink, and listens on the configured loopback address. Resolving the
// default static root from import.meta.url is the platform access the
// pure models layer avoids.
setLogSink(CONSOLE_SINK);
const DEFAULT_STATIC_ROOT = fileURLToPath(new URL("../dist/", import.meta.url));
const config = loadConfig({ env: process.env, defaults: { staticRoot: DEFAULT_STATIC_ROOT } });
// Durable store when DATABASE_URL is set (required in production by
// loadConfig), in-memory fallback for local dev (issue 06).
const store =
  config.databaseUrl !== undefined
    ? await createPostgresStore({ databaseUrl: config.databaseUrl })
    : createMemoryStore();
const routes = new Map<RouteKey, RouteHandler>([["GET /api/health", healthRouteHandler]]);
const server = createAppServer({
  routes,
  context: { store },
  staticRoot: config.staticRoot,
});
server.listen(config.port, config.host, () => {
  logEvent({ level: "INFO", event: "server.started", fields: { host: config.host, port: config.port, store: store.kind } });
});
