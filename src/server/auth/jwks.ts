// JWKS discovery and caching for issue 18: the discovery document of
// <AUTH_ISSUER>/.well-known/openid-configuration points at the jwks_uri;
// keys are cached and the set is re-fetched once on an unknown kid.

export type FetchResponse = {
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
};

export type FetchLike = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<FetchResponse>;

export type JsonWebKeySet = { keys: JsonWebKey[] };

export type DiscoveryDocument = {
  readonly issuer: string;
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  readonly jwksUri: string;
  readonly endSessionEndpoint?: string;
};

/** The global fetch, narrowed to the FetchLike shape. */
export const defaultFetch: FetchLike = (url, init) => fetch(url, init) as unknown as Promise<FetchResponse>;

async function fetchJson(options: { url: string; fetchImpl: FetchLike }): Promise<unknown> {
  const response = await options.fetchImpl(options.url, { method: "GET", headers: { accept: "application/json" } });
  if (!response.ok) throw new Error(`fetch ${options.url} failed with status ${response.status}`);
  return response.json();
}

/** Fetch and validate the IdP discovery document. */
export async function discoverIssuer(options: {
  issuer: string;
  fetchImpl?: FetchLike;
}): Promise<DiscoveryDocument> {
  const fetchImpl = options.fetchImpl ?? defaultFetch;
  const url = `${options.issuer}/.well-known/openid-configuration`;
  const document = (await fetchJson({ url, fetchImpl })) as Record<string, unknown>;
  for (const field of ["issuer", "authorization_endpoint", "token_endpoint", "jwks_uri"] as const) {
    if (typeof document[field] !== "string") throw new Error(`discovery document misses ${field}`);
  }
  return {
    issuer: document.issuer as string,
    authorizationEndpoint: document.authorization_endpoint as string,
    tokenEndpoint: document.token_endpoint as string,
    jwksUri: document.jwks_uri as string,
    endSessionEndpoint: typeof document.end_session_endpoint === "string" ? document.end_session_endpoint : undefined,
  };
}

/** Caching JWKS client: re-fetches the set once when the kid is unknown. */
export function createJwksClient(options: { jwksUri: string; fetchImpl?: FetchLike }): {
  getSigningKey(kid: string): Promise<JsonWebKey | null>;
} {
  const fetchImpl = options.fetchImpl ?? defaultFetch;
  let cachedKeys = new Map<string, JsonWebKey>();
  let fetched = false;

  const refresh = async (): Promise<void> => {
    const set = (await fetchJson({ url: options.jwksUri, fetchImpl })) as JsonWebKeySet;
    cachedKeys = new Map((set.keys ?? []).map((key) => [String(key.kid ?? ""), key]));
    fetched = true;
  };

  return {
    getSigningKey: async (kid: string): Promise<JsonWebKey | null> => {
      if (!fetched) await refresh();
      const known = cachedKeys.get(kid);
      if (known !== undefined) return known;
      await refresh();
      return cachedKeys.get(kid) ?? null;
    },
  };
}
