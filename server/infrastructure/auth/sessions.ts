import { randomBytes } from "node:crypto";
import { sessionId } from "../../models/auth.ts";
import type { AuthIdentity, SessionId } from "../../models/auth.ts";
import { storeKey } from "../../models/store.ts";
import type { StoreNamespace } from "../../models/store.ts";
import type { JsonValue } from "../../models/json.ts";
import { storeNamespaceOf } from "../../models/store.ts";
import type { StateStore } from "../../services/ports.ts";

// Server-side sessions (issue 18): the sid cookie carries only an
// opaque random identifier; the session record lives in the StateStore
// (durable on the deployed daily since issue 06) and is refreshed on
// every authenticated request within its TTL. Tokens never reach the
// page - only the opaque sid cookie does.

/** The store namespace holding every session record. */
export const AUTH_SESSIONS_NAMESPACE: StoreNamespace = storeNamespaceOf("auth-sessions");

/** The stored session record. */
export interface SessionRecord {
  readonly identity: AuthIdentity;
  /** The id_token, kept server-side for the logout id_token_hint. */
  readonly idToken: string;
  /** Last-seen time, seconds since the epoch. */
  readonly lastSeenAt: number;
}

/** Fields of createSessionStore. */
export interface CreateSessionStoreOptions {
  readonly store: StateStore;
  readonly ttlSeconds: number;
  /** Injectable clock in seconds; defaults to Date.now()/1000. */
  readonly now?: () => number;
}

/** The session store over the StateStore contract. */
export interface SessionStore {
  /** Creates a session for the identity, returning the new sid. */
  create(identity: AuthIdentity, idToken: string): Promise<SessionId>;
  /** Reads a session, refreshing last-seen within the TTL; undefined when absent or expired. */
  get(sid: SessionId): Promise<SessionRecord | undefined>;
  /** Destroys a session, returning whether it existed. */
  destroy(sid: SessionId): Promise<boolean>;
}

/** Creates the session store. */
export function createSessionStore(options: CreateSessionStoreOptions): SessionStore {
  const { store, ttlSeconds } = options;
  const now = options.now ?? (() => Math.floor(Date.now() / 1000));
  return {
    async create(identity, idToken) {
      const sid = sessionId(randomBytes(32).toString("hex"));
      const record: SessionRecord = { identity, idToken, lastSeenAt: now() };
      await store.set({ key: storeKey(`${AUTH_SESSIONS_NAMESPACE}/${sid}`), value: JSON.parse(JSON.stringify(record)) as JsonValue });
      return sid;
    },
    async get(sid) {
      const raw = await store.get(storeKey(`${AUTH_SESSIONS_NAMESPACE}/${sid}`));
      if (raw === undefined) {
        return undefined;
      }
      const record = raw as unknown as SessionRecord;
      if (now() - record.lastSeenAt > ttlSeconds) {
        await store.delete(storeKey(`${AUTH_SESSIONS_NAMESPACE}/${sid}`));
        return undefined;
      }
      const refreshed: SessionRecord = { ...record, lastSeenAt: now() };
      await store.set({ key: storeKey(`${AUTH_SESSIONS_NAMESPACE}/${sid}`), value: JSON.parse(JSON.stringify(refreshed)) as JsonValue });
      return refreshed;
    },
    async destroy(sid) {
      return store.delete(storeKey(`${AUTH_SESSIONS_NAMESPACE}/${sid}`));
    },
  };
}
