// Composition root of the dependency-free auth server (issue 18):
// parse the environment, configure logging, serve the /auth endpoints.

import { DEFAULT_PORT, parseAuthSettings } from "./auth/settings.ts";
import { createLogger } from "./auth/logger.ts";
import type { LogLevel } from "./auth/logger.ts";
import { createAuthServer } from "./auth/server.ts";

const settings = parseAuthSettings(process.env);
const level = (process.env.LOG_LEVEL ?? "INFO").toUpperCase() as LogLevel;
const logger = createLogger({ level, format: process.env.LOG_FORMAT === "json" ? "json" : "console" });
const server = createAuthServer({ settings, logger });
const port = Number(process.env.PORT ?? DEFAULT_PORT);
server.listen(port, () => {
  logger.info("auth_server_listening", { port });
});
