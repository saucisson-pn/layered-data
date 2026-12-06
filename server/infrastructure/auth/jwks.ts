import { InvalidAuthTokenError } from "../../models/errors.ts";
import type { JsonValue } from "../../models/json.ts";
import { isJsonValue } from "../../models/json.ts";
import { logEvent } from "../logger.ts";

// The JWKS client (issue 18): discovers the IdP from AUTH_ISSUER +
// /.well-known/openid-configuration, fetches and caches the JSON web
// key set, and re-fetches once on an unknown kid (key rotation). Zero
// dependencies: plain fetch plus node:crypto in jwt.ts.

/** How long a fetched document is cached before a background refetch. */
export const DISCOVERY_CACHE_TTL_MS = 5 * 60 * 1000;
export const JWKS_CACHE_TTL_MS = 5 * 60 * 1000;

/** One JSON web key as served by the IdP. */
export interface JsonWebKey {
  readonly kid: string;
  readonly kty: string;
  readonly alg: string;
  readonly use: string;
  readonly n: string;
  readonly e: string;
}

/** Fields of createJwksClient. */
export interface CreateJwksClientOptions {
  /** The OIDC issuer base URL, e.g. https://auth.linard.fr. */
  readonly issuer: string;
  /** Injectable fetch for tests; defaults to the global fetch. */
  readonly fetchFn?: typeof fetch;
}

/** The JWKS client: discovery plus a cached key set with kid lookup. */
export interface JwksClient {
  /** The discovered OIDC metadata (refreshed with the cache). */
  readonly metadata: () => Promise<OidcMetadata>;
  /** Returns the key for kid, re-fetching the key set once on a miss. */
  getKey(kid: string): Promise<JsonWebKey>;
}

/** The subset of the OIDC discovery document this app consumes. */
export interface OidcMetadata {
  readonly issuer: string;
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  readonly introspectionEndpoint: string;
  readonly endSessionEndpoint: string;
  readonly jwksUri: string;
}

interface CachedDocument<T> {
  readonly value: T;
  readonly fetchedAt: number;
}

/** Reads and parses a JSON document, failing loudly on a bad payload. */
async function fetchJson(options: {
  readonly url: string;
  readonly fetchFn: typeof fetch;
  readonly what: string;
}): Promise<JsonValue> {
  const { url, fetchFn, what } = options;
  const response = await fetchFn(url);
  if (!response.ok) {
    throw new InvalidAuthTokenError({ violation: `${what} fetch answered ${response.status} for ${url}` });
  }
  const payload: unknown = await response.json();
  if (!isJsonValue(payload)) {
    throw new InvalidAuthTokenError({ violation: `${what} fetch answered a malformed payload` });
  }
  return payload;
}

/** Reads a required string field of a discovery document. */
function requiredString(record: Record<string, JsonValue>, field: string, what: string): string {
  const value = record[field];
  if (typeof value !== "string" || value === "") {
    throw new InvalidAuthTokenError({ violation: `${what} is missing the ${field} field` });
  }
  return value;
}

/**
 * Creates the JWKS client for the issuer: the discovery document and
 * the key set are cached with their TTLs; a kid miss triggers one
 * re-fetch (key rotation), then fails loudly.
 */
export function createJwksClient(options: CreateJwksClientOptions): JwksClient {
  const { issuer, fetchFn = fetch } = options;
  const base = issuer.replace(/\/$/, "");
  let discovery: CachedDocument<OidcMetadata> | undefined;
  let keySet: CachedDocument<JsonWebKey[]> | undefined;

  const loadDiscovery = async (): Promise<OidcMetadata> => {
    if (discovery !== undefined && Date.now() - discovery.fetchedAt < DISCOVERY_CACHE_TTL_MS) {
      return discovery.value;
    }
    const payload = await fetchJson({
      url: `${base}/.well-known/openid-configuration`,
      fetchFn,
      what: "OIDC discovery",
    });
    const record = payload as Record<string, JsonValue>;
    const metadata: OidcMetadata = {
      issuer: requiredString(record, "issuer", "discovery"),
      authorizationEndpoint: requiredString(record, "authorization_endpoint", "discovery"),
      tokenEndpoint: requiredString(record, "token_endpoint", "discovery"),
      introspectionEndpoint: requiredString(record, "introspection_endpoint", "discovery"),
      endSessionEndpoint: requiredString(record, "end_session_endpoint", "discovery"),
      jwksUri: requiredString(record, "jwks_uri", "discovery"),
    };
    if (metadata.issuer !== issuer) {
      throw new InvalidAuthTokenError({ violation: `discovery issuer ${metadata.issuer} does not match AUTH_ISSUER ${issuer}` });
    }
    discovery = { value: metadata, fetchedAt: Date.now() };
    return metadata;
  };

  const loadKeySet = async (): Promise<JsonWebKey[]> => {
    if (keySet !== undefined && Date.now() - keySet.fetchedAt < JWKS_CACHE_TTL_MS) {
      return keySet.value;
    }
    const metadata = await loadDiscovery();
    const payload = await fetchJson({ url: metadata.jwksUri, fetchFn, what: "JWKS" });
    const keys = (payload as Record<string, JsonValue>).keys;
    if (!Array.isArray(keys)) {
      throw new InvalidAuthTokenError({ violation: "JWKS payload has no keys array" });
    }
    const parsed: JsonWebKey[] = keys.map((entry) => {
      const record = entry as Record<string, JsonValue>;
      return {
        kid: requiredString(record, "kid", "JWKS key"),
        kty: requiredString(record, "kty", "JWKS key"),
        alg: requiredString(record, "alg", "JWKS key"),
        use: requiredString(record, "use", "JWKS key"),
        n: requiredString(record, "n", "JWKS key"),
        e: requiredString(record, "e", "JWKS key"),
      };
    });
    keySet = { value: parsed, fetchedAt: Date.now() };
    return parsed;
  };

  return {
    metadata: loadDiscovery,
    async getKey(kid: string): Promise<JsonWebKey> {
      const keys = await loadKeySet();
      const found = keys.find((key) => key.kid === kid);
      if (found !== undefined) {
        return found;
      }
      // Unknown kid: re-fetch once (key rotation), then fail loudly.
      logEvent({ level: "DEBUG", event: "auth.jwks.refetch", fields: { kid } });
      keySet = undefined;
      const rotated = await loadKeySet();
      const afterRotation = rotated.find((key) => key.kid === kid);
      if (afterRotation === undefined) {
        throw new InvalidAuthTokenError({ violation: `no JWKS key for kid ${kid}` });
      }
      return afterRotation;
    },
  };
}
