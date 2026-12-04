import { healthRouteHandler } from "./infrastructure/routes/health.ts";
import { createAppServer } from "./infrastructure/server.ts";
import { createMemoryStore } from "./infrastructure/store/memory.ts";
import { loadConfig } from "./models/settings.ts";
import type { RouteHandler, RouteKey } from "./services/router.ts";

// Composition root and the only entry point: builds the store,
// registers the routes, wires the node:http adapter and listens on the
// configured loopback address.
const config = loadConfig(process.env);
const store = createMemoryStore();
const routes = new Map<RouteKey, RouteHandler>([["GET /api/health", healthRouteHandler]]);
const server = createAppServer({
  routes,
  context: { store },
  staticRoot: config.staticRoot,
});
server.listen(config.port, config.host, () => {
  console.info("server.started", { host: config.host, port: config.port, store: store.kind });
});
