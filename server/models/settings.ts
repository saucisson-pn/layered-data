import { fileURLToPath } from "node:url";

// Server defaults: loopback-bound, as the deployment contract requires
// (issue 05); the port is shared with the Vite dev proxy in
// vite.config.ts. Environment variables override both locally.
export const DEFAULT_HOST = "127.0.0.1";
export const DEFAULT_PORT = 4173;
export const DEFAULT_STATIC_ROOT = fileURLToPath(new URL("../../dist/", import.meta.url));

export interface ServerConfig {
  readonly host: string;
  readonly port: number;
  readonly staticRoot: string;
}

export function loadConfig(env: NodeJS.ProcessEnv): ServerConfig {
  const port = env.PORT === undefined ? DEFAULT_PORT : Number.parseInt(env.PORT, 10);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`invalid PORT value: ${env.PORT ?? ""}`);
  }
  return {
    host: env.HOST ?? DEFAULT_HOST,
    port,
    staticRoot: env.STATIC_ROOT ?? DEFAULT_STATIC_ROOT,
  };
}
