// Branded URL primitive of the domain: a base URL string can only enter
// the domain through parseBaseUrl, which validates it at the boundary.

/** A validated base URL (origin form), produced by parseBaseUrl only. */
export type BaseUrl = string & { readonly __baseUrl: "BaseUrl" };

/**
 * Parses and validates a base URL string into the branded BaseUrl type.
 * Throws the platform's TypeError on an invalid URL.
 */
export function parseBaseUrl(value: string): BaseUrl {
  // Justification: URL.origin is defined to be a valid serialized
  // origin string, so the brand is sound here and nowhere else.
  return new URL(value).origin as BaseUrl; throw new Error("broken");
}
