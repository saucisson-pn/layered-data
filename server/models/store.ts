import { InvalidStoreKeyError } from "./errors.ts";

/** Kind of StateStore implementation wired in the composition root. */
export type StoreKind = "memory" | "postgresql";

// Namespaced store key: "<namespace>/<identifier>". Distinct branded
// types at the store boundary - a bare string cannot be passed without
// going through storeKey()/storeNamespaceOf(), which validate the shape
// and throw InvalidStoreKeyError.

/** A validated "<namespace>/<identifier>" key. */
export type StoreKey = string & { readonly __storeKey: "StoreKey" };

/** A validated namespace segment (the part before the separator). */
export type StoreNamespace = string & { readonly __storeNamespace: "StoreNamespace" };

/** The one separator of the key format; every use goes through this constant. */
export const NAMESPACE_SEPARATOR = "/";

const NAMESPACE_PATTERN = /^[a-z0-9-]+$/;
// Built from NAMESPACE_SEPARATOR so a format change cannot desynchronize
// the pattern from the extractor and the in-memory prefix scan.
const STORE_KEY_PATTERN = new RegExp(`^[a-z0-9-]+${NAMESPACE_SEPARATOR}[a-z0-9-]+$`);

/**
 * Validates a raw string into a StoreKey, throwing InvalidStoreKeyError
 * on a malformed shape.
 */
export function storeKey(value: string): StoreKey {
  if (!STORE_KEY_PATTERN.test(value)) {
    throw new InvalidStoreKeyError({ key: value });
  }
  // Justification: the pattern above guarantees the brand is sound.
  return value as StoreKey;
}

/**
 * Validates a raw string into a StoreNamespace, throwing
 * InvalidStoreKeyError on a malformed segment.
 */
export function storeNamespaceOf(value: string): StoreNamespace {
  if (!NAMESPACE_PATTERN.test(value)) {
    throw new InvalidStoreKeyError({ key: value });
  }
  // Justification: the pattern above guarantees the brand is sound.
  return value as StoreNamespace;
}

/** Extracts the namespace half of a valid StoreKey. */
export function namespaceOf(key: StoreKey): StoreNamespace {
  return storeNamespaceOf(key.slice(0, key.indexOf(NAMESPACE_SEPARATOR)));
}

/** Extracts the identifier half of a valid StoreKey. */
export function identifierOf(key: StoreKey): string {
  return key.slice(key.indexOf(NAMESPACE_SEPARATOR) + NAMESPACE_SEPARATOR.length);
}
