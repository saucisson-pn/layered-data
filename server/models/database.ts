import { InvalidConfigError } from "./errors.ts";

// The DATABASE_URL boundary of the server (issue 06): a validated
// postgresql:// URL parsed into its connection fields. Pure domain -
// no socket, no Node builtin, no logging. The password stays inside
// the parsed record and is never logged; the error types carry no
// secret either.

/** Default TCP port of PostgreSQL, used when DATABASE_URL has none. */
export const DEFAULT_POSTGRES_PORT = 5432;

/** The closed set of sslmode values DATABASE_URL accepts. */
export type SslMode = "disable" | "require";

/** A validated DATABASE_URL string, produced by parseDatabaseUrl only. */
export type DatabaseUrl = string & { readonly __databaseUrl: "DatabaseUrl" };

/** The connection fields parsed out of a DatabaseUrl. */
export interface ParsedDatabaseUrl {
  readonly url: DatabaseUrl;
  readonly host: string;
  readonly port: number;
  readonly database: string;
  readonly user: string;
  readonly password: string;
  readonly sslMode: SslMode;
}

/** The one query parameter DATABASE_URL accepts besides the path. */
const SSL_MODE_PARAMETER = "sslmode";

/**
 * Parses and validates a raw DATABASE_URL into its connection fields,
 * throwing InvalidConfigError on any malformed shape. Accepts the
 * postgresql:// and postgres:// schemes, an explicit or default port,
 * and sslmode=disable (default) or sslmode=require.
 */
// The raw URL may carry credentials, so parse failures never embed it
// in the typed error (no secret in errors or logs - ADR-0004).
const REDACTED_DATABASE_URL = "<redacted: DATABASE_URL may contain credentials>";

export function parseDatabaseUrl(value: string): ParsedDatabaseUrl {
  try {
    return parseValidated(value);
  } catch (error) {
    if (error instanceof InvalidConfigError) {
      throw error;
    }
    throw new InvalidConfigError({ name: "DATABASE_URL", value: REDACTED_DATABASE_URL, cause: error });
  }
}

function parseValidated(value: string): ParsedDatabaseUrl {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch (error) {
    throw new InvalidConfigError({ name: "DATABASE_URL", value: REDACTED_DATABASE_URL, cause: error });
  }
  if (parsed.protocol !== "postgresql:" && parsed.protocol !== "postgres:") {
    throw new InvalidConfigError({ name: "DATABASE_URL", value: REDACTED_DATABASE_URL });
  }
  const host = parsed.hostname;
  if (host === "") {
    throw new InvalidConfigError({ name: "DATABASE_URL", value: REDACTED_DATABASE_URL });
  }
  // URL already rejects non-digit and out-of-range ports; an absent
  // port means the PostgreSQL default.
  const port = parsed.port === "" ? DEFAULT_POSTGRES_PORT : Number.parseInt(parsed.port, 10);
  const database = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
  if (database === "") {
    throw new InvalidConfigError({ name: "DATABASE_URL", value: REDACTED_DATABASE_URL });
  }
  const user = decodeURIComponent(parsed.username);
  if (user === "") {
    throw new InvalidConfigError({ name: "DATABASE_URL", value: REDACTED_DATABASE_URL });
  }
  const password = decodeURIComponent(parsed.password);
  for (const parameter of parsed.searchParams.keys()) {
    if (parameter !== SSL_MODE_PARAMETER) {
      throw new InvalidConfigError({ name: "DATABASE_URL", value: REDACTED_DATABASE_URL });
    }
  }
  const rawSslMode = parsed.searchParams.get(SSL_MODE_PARAMETER) ?? "disable";
  if (rawSslMode !== "disable" && rawSslMode !== "require") {
    throw new InvalidConfigError({ name: "DATABASE_URL", value: REDACTED_DATABASE_URL });
  }
  const sslMode: SslMode = rawSslMode;
  // Justification: every field above was validated, so the brand is sound.
  return { url: value as DatabaseUrl, host, port, database, user, password, sslMode };
}
