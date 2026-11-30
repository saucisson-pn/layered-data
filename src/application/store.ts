import type { JsonValue } from "../domain/json.ts";
import { err, ok, type Result } from "../domain/result.ts";

declare const NAMESPACE_BRAND: unique symbol;
declare const KEY_BRAND: unique symbol;

/**
 * A store namespace: a validated identifier, branded so a bare string
 * cannot pose as one (ADR-0008 C2). Brands are produced only by the
 * parse functions below.
 */
export type StoreNamespace = string & { readonly [NAMESPACE_BRAND]: "StoreNamespace" };

/** A store key: same branding discipline as the namespace. */
export type StoreKey = string & { readonly [KEY_BRAND]: "StoreKey" };

const NAMESPACE_PATTERN = /^[a-z][a-z0-9-]{0,63}$/u;
const MAX_KEY_LENGTH = 256;

/** Typed store errors: the failure variant of every store operation. */
export type StoreError =
  | { kind: "invalid-namespace"; value: string }
  | { kind: "invalid-key"; value: string };

/** Result of a store operation. */
export type StoreResult<T> = Result<T, StoreError>;

/**
 * Parse an untrusted string into a StoreNamespace at the boundary
 * (ADR-0008 C3: parse, don't validate).
 */
export function parseStoreNamespace(value: string): StoreResult<StoreNamespace> {
  if (!NAMESPACE_PATTERN.test(value)) return err({ kind: "invalid-namespace", value });
  // The cast is the sanctioned brand-production point: the pattern
  // above is the only fact the brand claims.
  return ok(value as StoreNamespace);
}

/** Parse an untrusted string into a StoreKey at the boundary. */
export function parseStoreKey(value: string): StoreResult<StoreKey> {
  if (value.length === 0 || value.length > MAX_KEY_LENGTH) {
    return err({ kind: "invalid-key", value });
  }
  return ok(value as StoreKey);
}

/** One stored record: its value plus the revision of the last write. */
export type StoreRecord = {
  namespace: StoreNamespace;
  key: StoreKey;
  value: JsonValue;
  revision: number;
};

/**
 * The one state-store contract of the server (issue 02): every
 * server-side state - review verdicts, rate-limit counters, editor
 * sessions, shared layers - is written and read through this
 * interface forever. The in-memory implementation is the permanent
 * local-dev fallback; the PostgreSQL implementation is issue 06.
 */
export interface StateStore {
  read(args: { namespace: StoreNamespace; key: StoreKey }): StoreResult<StoreRecord | null>;
  write(args: {
    namespace: StoreNamespace;
    key: StoreKey;
    value: JsonValue;
  }): StoreResult<StoreRecord>;
  remove(args: { namespace: StoreNamespace; key: StoreKey }): StoreResult<boolean>;
  list(args: { namespace: StoreNamespace }): StoreResult<StoreRecord[]>;
}
