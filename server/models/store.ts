import { InvalidStoreKeyError } from "./errors.ts";

export type StoreKind = "memory" | "postgresql";

// Namespaced store key: "<namespace>/<identifier>". A distinct type at
// the store boundary - a bare string cannot be passed without going
// through storeKey(), which validates the shape and throws
// InvalidStoreKeyError.
export type StoreKey = string & { readonly __storeKey: "StoreKey" };

const STORE_KEY_PATTERN = /^[a-z0-9-]+\/[a-z0-9-]+$/;

export function storeKey(value: string): StoreKey {
  if (!STORE_KEY_PATTERN.test(value)) {
    throw new InvalidStoreKeyError(value);
  }
  return value as StoreKey;
}

export function storeNamespace(key: StoreKey): string {
  return key.slice(0, key.indexOf("/"));
}
