import { fileURLToPath } from "node:url";
import { healthRouteHandler } from "./infrastructure/routes/health.ts";
import { logEvent } from "./infrastructure/logger.ts";
import { createAppServer } from "./infrastructure/server.ts";
import { createMemoryStore } from "./infrastructure/store/memory.ts";
import { loadConfig } from "./models/settings.ts";
import type { RouteHandler, RouteKey } from "./infrastructure/router.ts";

// Composition root and the only entry point: builds the store,
// registers the routes, wires the node:http adapter and listens on the
// configured loopback address. Resolving the default static root from
// import.meta.url is the platform access the pure models layer avoids.
const DEFAULT_STATIC_ROOT = fileURLToPath(new URL("../dist/", import.meta.url));
const config = loadConfig(process.env, { staticRoot: DEFAULT_STATIC_ROOT });
const store = createMemoryStore();
const routes = new Map<RouteKey, RouteHandler>([["GET /api/health", healthRouteHandler]]);
const server = createAppServer({
  routes,
  context: { store },
  staticRoot: config.staticRoot,
});
server.listen(config.port, config.host, () => {
  logEvent("server.started", { host: config.host, port: config.port, store: store.kind });
});
