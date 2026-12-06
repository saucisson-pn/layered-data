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

// The authentication block (issue 18/19, ADR-0103 draft): AUTH_DISABLED=1
// bypasses every credential check for local development only - the boot
// refuses AUTH_DISABLED=1 with NODE_ENV=production. Otherwise AUTH_ISSUER
// plus the Web client credentials are required; the API client credentials
// serve PAT introspection. No endpoint URL is hardcoded: everything is
// discovered from AUTH_ISSUER + /.well-known/openid-configuration.
export const AUTH_FLAG_OFF = "0";
export const AUTH_FLAG_ON = "1";
/** Default session inactivity TTL, in seconds (24 h). */
export const DEFAULT_SESSION_TTL_SECONDS = 86400;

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

/** The resolved authentication configuration (issue 18/19). */
export interface AuthConfig {
  /** True when AUTH_DISABLED=1 (local development only, never production). */
  readonly disabled: boolean;
  /** The OIDC issuer base URL, undefined when auth is disabled. */
  readonly issuer: string | undefined;
  readonly clientId: string | undefined;
  readonly clientSecret: string | undefined;
  readonly apiClientId: string | undefined;
  readonly apiClientSecret: string | undefined;
  /** The accepted audiences for Bearer JWTs (default: both client ids). */
  readonly allowedAudiences: readonly string[];
  /** The public base URL of the app, undefined to derive per request. */
  readonly publicBaseUrl: string | undefined;
  /** Whether the session cookie carries the Secure attribute. */
  readonly cookieSecure: boolean;
  readonly sessionTtlSeconds: number;
}

/** Resolved server configuration. */
export interface ServerConfig {
  readonly host: Host;
  readonly port: number;
  readonly staticRoot: string;
  readonly databaseUrl: ParsedDatabaseUrl | undefined;
  readonly dailyReviewEnabled: boolean;
  readonly auth: AuthConfig;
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
  const auth = parseAuthConfig({ env, nodeEnv });
  return {
    host: hostAddress(env.HOST ?? DEFAULT_HOST),
    port,
    staticRoot: env.STATIC_ROOT ?? defaults.staticRoot,
    databaseUrl,
    dailyReviewEnabled: rawDailyReview === DAILY_REVIEW_FLAG_ON,
    auth,
  };
}

/** Fields of parseAuthConfig. */
interface ParseAuthConfigOptions {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly nodeEnv: string;
}

/**
 * Parses the AUTH_* overrides (issue 18/19). AUTH_DISABLED=1 is a local
 * development bypass and is refused outright in production; otherwise
 * AUTH_ISSUER and the Web client credentials are required, and the API
 * client credentials are required for PAT introspection. The issuer
 * must be an https URL; the secret values are never logged.
 */
function parseAuthConfig(options: ParseAuthConfigOptions): AuthConfig {
  const { env, nodeEnv } = options;
  const rawDisabled = env.AUTH_DISABLED ?? AUTH_FLAG_OFF;
  if (rawDisabled !== AUTH_FLAG_OFF && rawDisabled !== AUTH_FLAG_ON) {
    throw new InvalidConfigError({ name: "AUTH_DISABLED", value: env.AUTH_DISABLED ?? "" });
  }
  const disabled = rawDisabled === AUTH_FLAG_ON;
  if (disabled && nodeEnv === PRODUCTION_ENV) {
    throw new MissingConfigError({
      name: "AUTH_DISABLED",
      requirement: `NODE_ENV=${PRODUCTION_ENV} must never run with authentication disabled (issue 19)`,
    });
  }
  const optional = (name: string): string | undefined => {
    const value = env[name];
    return value === undefined || value === "" ? undefined : value;
  };
  if (disabled) {
    return {
      disabled: true,
      issuer: undefined,
      clientId: undefined,
      clientSecret: undefined,
      apiClientId: undefined,
      apiClientSecret: undefined,
      allowedAudiences: [],
      publicBaseUrl: undefined,
      cookieSecure: env.AUTH_COOKIE_SECURE === "1" || nodeEnv === PRODUCTION_ENV,
      sessionTtlSeconds: parseSessionTtl(env.AUTH_SESSION_TTL_SECONDS),
    };
  }
  const issuer = optional("AUTH_ISSUER");
  if (issuer === undefined) {
    throw new MissingConfigError({ name: "AUTH_ISSUER", requirement: "required when AUTH_DISABLED is not 1" });
  }
  if (!/^https:\/\/[^/]+$/.test(issuer)) {
    throw new InvalidConfigError({ name: "AUTH_ISSUER", value: issuer });
  }
  const clientId = optional("AUTH_CLIENT_ID");
  const clientSecret = optional("AUTH_CLIENT_SECRET");
  const apiClientId = optional("AUTH_API_CLIENT_ID");
  const apiClientSecret = optional("AUTH_API_CLIENT_SECRET");
  if (clientId === undefined || clientSecret === undefined) {
    throw new MissingConfigError({
      name: "AUTH_CLIENT_ID/AUTH_CLIENT_SECRET",
      requirement: "the Web OIDC client credentials are required when AUTH_DISABLED is not 1 (issue 18)",
    });
  }
  if (apiClientId === undefined || apiClientSecret === undefined) {
    throw new MissingConfigError({
      name: "AUTH_API_CLIENT_ID/AUTH_API_CLIENT_SECRET",
      requirement: "the API client credentials are required for PAT introspection (issue 19)",
    });
  }
  const rawAudiences = optional("AUTH_ALLOWED_AUDIENCES");
  const allowedAudiences = rawAudiences === undefined ? [clientId, apiClientId] : rawAudiences.split(",").map((entry) => entry.trim()).filter((entry) => entry !== "");
  if (allowedAudiences.length === 0) {
    throw new InvalidConfigError({ name: "AUTH_ALLOWED_AUDIENCES", value: env.AUTH_ALLOWED_AUDIENCES ?? "" });
  }
  const publicBaseUrl = optional("AUTH_PUBLIC_BASE_URL");
  if (publicBaseUrl !== undefined && !/^https?:\/\/.+/.test(publicBaseUrl)) {
    throw new InvalidConfigError({ name: "AUTH_PUBLIC_BASE_URL", value: publicBaseUrl });
  }
  return {
    disabled: false,
    issuer,
    clientId,
    clientSecret,
    apiClientId,
    apiClientSecret,
    allowedAudiences,
    publicBaseUrl,
    cookieSecure: env.AUTH_COOKIE_SECURE === undefined ? nodeEnv === PRODUCTION_ENV : env.AUTH_COOKIE_SECURE === "1",
    sessionTtlSeconds: parseSessionTtl(env.AUTH_SESSION_TTL_SECONDS),
  };
}

/** Parses the optional session TTL override, defaulting to 24 h. */
function parseSessionTtl(raw: string | undefined): number {
  if (raw === undefined || raw === "") {
    return DEFAULT_SESSION_TTL_SECONDS;
  }
  if (!/^\d+$/.test(raw)) {
    throw new InvalidConfigError({ name: "AUTH_SESSION_TTL_SECONDS", value: raw });
  }
  const ttl = Number.parseInt(raw, 10);
  if (ttl <= 0) {
    throw new InvalidConfigError({ name: "AUTH_SESSION_TTL_SECONDS", value: raw });
  }
  return ttl;
}
