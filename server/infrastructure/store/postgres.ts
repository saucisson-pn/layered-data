import { isJsonValue } from "../../models/json.ts";
import type { JsonValue } from "../../models/json.ts";
import type { ParsedDatabaseUrl } from "../../models/database.ts";
import { identifierOf, namespaceOf, storeKey } from "../../models/store.ts";
import type { StoreKey, StoreNamespace } from "../../models/store.ts";
import type { CounterEntry, StateStore, StoreEntry } from "../../services/ports.ts";
import { logEvent } from "../logger.ts";
import { connectPostgres } from "./postgresClient.ts";
import type { PostgresClient } from "./postgresClient.ts";

// The durable StateStore over PostgreSQL (issue 06): one table keyed by
// (namespace, identifier), values as jsonb. The schema is created by an
// idempotent migration at connect, so the store also works against a
// database whose initdb volume predates it. The wire client
// (postgresClient.ts) owns the protocol; this adapter owns the schema
// and the StateStore mapping.

// Two statements, sent separately: the extended query protocol used by
// the client accepts one statement per Parse message.
const MIGRATION_STATEMENTS: readonly string[] = [
  "CREATE SCHEMA IF NOT EXISTS layered_data",
  `CREATE TABLE IF NOT EXISTS layered_data.state_store (
    namespace text NOT NULL,
    identifier text NOT NULL,
    value jsonb NOT NULL,
    PRIMARY KEY (namespace, identifier)
  )`,
];

/** The PostgreSQL-backed StateStore. */
export class PostgresStore implements StateStore {
  readonly kind = "postgresql" as const;
  private readonly client: PostgresClient;

  constructor(client: PostgresClient) {
    this.client = client;
  }

  async get(key: StoreKey): Promise<JsonValue | undefined> {
    const result = await this.client.query({
      text: "SELECT value FROM layered_data.state_store WHERE namespace = $1 AND identifier = $2",
      params: [namespaceOf(key), identifierOf(key)],
    });
    const row = result.rows[0];
    if (row === undefined) return undefined;
    const raw = row[0];
    if (raw === null || raw === undefined) return undefined;
    const parsed: unknown = JSON.parse(raw);
    if (!isJsonValue(parsed)) {
      throw new Error(`corrupt store value for key ${key}`);
    }
    return parsed;
  }

  async set(entry: StoreEntry): Promise<void> {
    await this.client.query({
      text: `INSERT INTO layered_data.state_store (namespace, identifier, value)
             VALUES ($1, $2, $3)
             ON CONFLICT (namespace, identifier) DO UPDATE SET value = EXCLUDED.value`,
      params: [namespaceOf(entry.key), identifierOf(entry.key), JSON.stringify(entry.value)],
    });
  }

  async setIfAbsent(entry: StoreEntry): Promise<boolean> {
    const result = await this.client.query({
      text: `INSERT INTO layered_data.state_store (namespace, identifier, value)
             VALUES ($1, $2, $3)
             ON CONFLICT (namespace, identifier) DO NOTHING
             RETURNING identifier`,
      params: [namespaceOf(entry.key), identifierOf(entry.key), JSON.stringify(entry.value)],
    });
    return result.rows.length > 0;
  }

  async increment(entry: CounterEntry): Promise<number> {
    // One statement, so the read-add-write is atomic on the server:
    // concurrent increments of one key can never lose an update.
    const result = await this.client.query({
      text: `INSERT INTO layered_data.state_store (namespace, identifier, value)
             VALUES ($1, $2, $3::jsonb)
             ON CONFLICT (namespace, identifier)
             DO UPDATE SET value = to_jsonb(((layered_data.state_store.value #>> '{}')::numeric + $4::numeric))
             RETURNING value #>> '{}'`,
      params: [namespaceOf(entry.key), identifierOf(entry.key), JSON.stringify(entry.delta), String(entry.delta)],
    });
    const raw = result.rows[0]?.[0];
    if (raw === null || raw === undefined) {
      throw new Error(`increment returned no counter value for key ${entry.key}`);
    }
    const value = Number(raw);
    if (!Number.isFinite(value)) {
      throw new Error(`corrupt counter value for key ${entry.key}`);
    }
    return value;
  }

  async delete(key: StoreKey): Promise<boolean> {
    const result = await this.client.query({
      text: "DELETE FROM layered_data.state_store WHERE namespace = $1 AND identifier = $2 RETURNING identifier",
      params: [namespaceOf(key), identifierOf(key)],
    });
    return result.rows.length > 0;
  }

  async keys(namespace: StoreNamespace): Promise<StoreKey[]> {
    const result = await this.client.query({
      text: "SELECT identifier FROM layered_data.state_store WHERE namespace = $1 ORDER BY identifier ASC",
      params: [namespace],
    });
    // storeKey validates the shape and throws InvalidStoreKeyError on a
    // malformed cell - the brand is produced at the boundary, not cast.
    return result.rows.map((row) => storeKey(`${namespace}/${row[0] ?? ""}`));
  }
}

/** Wraps an already-connected client (tests inject a stub client here). */
export function createPostgresStoreFromClient(options: { readonly client: PostgresClient }): StateStore {
  return new PostgresStore(options.client);
}

/**
 * Connects, migrates, and returns the durable store. Socket and
 * authentication failures surface as typed StoreUnavailableError /
 * PostgresError from the client (fail fast at boot).
 */
export async function createPostgresStore(options: {
  readonly databaseUrl: ParsedDatabaseUrl;
}): Promise<StateStore> {
  const client = await connectPostgres({ databaseUrl: options.databaseUrl });
  for (const statement of MIGRATION_STATEMENTS) {
    await client.query({ text: statement });
  }
  logEvent({
    level: "INFO",
    event: "store.postgres.ready",
    fields: { host: options.databaseUrl.host, port: options.databaseUrl.port, database: options.databaseUrl.database },
  });
  return new PostgresStore(client);
}
