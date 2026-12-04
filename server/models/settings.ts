// Server defaults: loopback-bound, as the deployment contract requires
// (issue 05); the port is shared with the Vite dev proxy in
// vite.config.ts. Environment variables override both locally.
// This module is pure domain: it imports no Node builtin - resolving
// the default static root from import.meta.url is the composition
// root's job (server/main.ts).

/** Default bind address: loopback only, never exposed. */
export const DEFAULT_HOST = "127.0.0.1";
/** Default TCP port, shared with the Vite dev proxy. */
export const DEFAULT_PORT = 4173;
/** Highest valid TCP port, used to validate the PORT override. */
export const MAX_TCP_PORT = 65535;

/** Resolved server configuration. */
export interface ServerConfig {
  readonly host: string;
  readonly port: number;
  readonly staticRoot: string;
}

/**
 * Validates environment overrides into a ServerConfig. Pure: the
 * caller supplies the default static root, so this layer stays free of
 * Node platform access.
 */
export function loadConfig(
  env: Readonly<Record<string, string | undefined>>,
  defaults: { readonly staticRoot: string },
): ServerConfig {
  const port = env.PORT === undefined ? DEFAULT_PORT : Number.parseInt(env.PORT, 10);
  if (!Number.isInteger(port) || port <= 0 || port > MAX_TCP_PORT) {
    throw new Error(`invalid PORT value: ${env.PORT ?? ""}`);
  }
  return {
    host: env.HOST ?? DEFAULT_HOST,
    port,
    staticRoot: env.STATIC_ROOT ?? defaults.staticRoot,
  };
}
