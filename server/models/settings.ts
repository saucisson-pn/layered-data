import { InvalidConfigError } from "./errors.ts";

// Server defaults: loopback-bound, as the deployment contract requires
// (issue 05). Environment variables override both locally. This module
// is pure domain: it imports no Node builtin - resolving the default
// static root from import.meta.url is the composition root's job
// (server/main.ts).

/** Default bind address: loopback only, never exposed. */
export const DEFAULT_HOST = "127.0.0.1";
/** Default TCP port, shared with the Vite dev proxy. */
export const DEFAULT_PORT = 4173;
/** Highest valid TCP port, used to validate the PORT override. */
export const MAX_TCP_PORT = 65535;

/** A validated bind host, produced by hostAddress only. */
export type Host = string & { readonly __host: "Host" };

/**
 * Validates a raw host string into the branded Host type, throwing
 * InvalidConfigError on an empty value.
 */
export function hostAddress(value: string): Host {
  if (value.trim() === "") {
    throw new InvalidConfigError({ name: "HOST", value });
  }
  // Justification: the non-empty check above guarantees the brand is sound.
  return value as Host;
}

/** Resolved server configuration. */
export interface ServerConfig {
  readonly host: Host;
  readonly port: number;
  readonly staticRoot: string;
}

/** Fields of loadConfig: the environment and the caller-supplied defaults. */
export interface LoadConfigOptions {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly defaults: { readonly staticRoot: string };
}

/**
 * Validates environment overrides into a ServerConfig. Pure and single
 * named-parameters: the caller supplies the default static root, so
 * this layer stays free of Node platform access. An invalid PORT or
 * HOST is an expected input failure and throws InvalidConfigError.
 */
export function loadConfig(options: LoadConfigOptions): ServerConfig {
  const { env, defaults } = options;
  const rawPort = env.PORT ?? String(DEFAULT_PORT);
  // Strict digits-only parse: Number.parseInt would silently truncate
  // "8080abc" to 8080 and accept "5e2" as 5.
  if (!/^\d+$/.test(rawPort)) {
    throw new InvalidConfigError({ name: "PORT", value: env.PORT ?? "" });
  }
  const port = Number.parseInt(rawPort, 10);
  if (port <= 0 || port > MAX_TCP_PORT) {
    throw new InvalidConfigError({ name: "PORT", value: env.PORT ?? "" });
  }
  return {
    host: hostAddress(env.HOST ?? DEFAULT_HOST),
    port,
    staticRoot: env.STATIC_ROOT ?? defaults.staticRoot,
  };
}
