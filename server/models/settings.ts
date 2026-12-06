import { InvalidConfigError, MissingConfigError } from "./errors.ts";
import type { ParsedDatabaseUrl } from "./database.ts";
import { parseDatabaseUrl } from "./database.ts";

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
/** The NODE_ENV value that marks the deployed daily (issue 06 guard). */
export const PRODUCTION_ENV = "production";
/** The NODE_ENV value used when the variable is unset. */
export const DEFAULT_NODE_ENV = "development";

// The daily-review feature flag (issue 08, ADR-0102 draft): the
// /api/review-verdicts routes are registered only when it is on.
// Default: off; the deployed daily turns it on explicitly, and the
// authenticated review panel of issue 21 builds on these records.
export const DAILY_REVIEW_FLAG_OFF = "0";
export const DAILY_REVIEW_FLAG_ON = "1";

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
  readonly databaseUrl: ParsedDatabaseUrl | undefined;
  readonly dailyReviewEnabled: boolean;
}

/** Fields of loadConfig: the environment and the caller-supplied defaults. */
export interface LoadConfigOptions {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly defaults: { readonly staticRoot: string };
}

/**
 * Validates environment overrides into a ServerConfig. Pure and single
 * named-parameters: the caller supplies the default static root, so
 * this layer stays free of Node platform access. An invalid PORT,
 * HOST or DATABASE_URL is an expected input failure and throws
 * InvalidConfigError; DATABASE_URL is optional locally but required
 * when NODE_ENV=production - the deployed daily always runs on the
 * durable store (rebuild plan, issue 06), so that combination throws
 * MissingConfigError and the boot fails fast.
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
  const rawDatabaseUrl = env.DATABASE_URL;
  const databaseUrl =
    rawDatabaseUrl === undefined || rawDatabaseUrl === "" ? undefined : parseDatabaseUrl(rawDatabaseUrl);
  const nodeEnv = env.NODE_ENV ?? DEFAULT_NODE_ENV;
  if (nodeEnv === PRODUCTION_ENV && databaseUrl === undefined) {
    throw new MissingConfigError({
      name: "DATABASE_URL",
      requirement: `NODE_ENV=${PRODUCTION_ENV} runs on the durable PostgreSQL store (issue 06)`,
    });
  }
  const rawDailyReview = env.DAILY_REVIEW_ENABLED ?? DAILY_REVIEW_FLAG_OFF;
  if (rawDailyReview !== DAILY_REVIEW_FLAG_OFF && rawDailyReview !== DAILY_REVIEW_FLAG_ON) {
    throw new InvalidConfigError({ name: "DAILY_REVIEW_ENABLED", value: env.DAILY_REVIEW_ENABLED ?? "" });
  }
  return {
    host: hostAddress(env.HOST ?? DEFAULT_HOST),
    port,
    staticRoot: env.STATIC_ROOT ?? defaults.staticRoot,
    databaseUrl,
    dailyReviewEnabled: rawDailyReview === DAILY_REVIEW_FLAG_ON,
  };
}
