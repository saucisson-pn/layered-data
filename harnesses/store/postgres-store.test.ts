import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { InvalidStoreKeyError } from "../../server/models/errors.ts";
import { storeNamespaceOf } from "../../server/models/store.ts";
import { createPostgresStoreFromClient } from "../../server/infrastructure/store/postgres.ts";
import type { PostgresClient } from "../../server/infrastructure/store/postgresClient.ts";

// Unit anchor for the PostgreSQL store mapping without a database: a
// stub client stands in for the wire. Pins that keys() validates cells
// through storeKey() instead of casting (review finding on PR #81).

/** A stub client returning the given rows for any query. */
function stubClient(rows: readonly (readonly (string | null)[])[]): PostgresClient {
  return {
    query: () => Promise.resolve({ rows, commandTag: "SELECT 1" }),
    end: () => Promise.resolve(),
  };
}

void describe("PostgresStore mapping", () => {
  void it("builds keys through the validating storeKey factory", async () => {
    const store = createPostgresStoreFromClient({ client: stubClient([["ok-identifier"]]) });
    const keys = await store.keys(storeNamespaceOf("layers"));
    assert.deepEqual(keys, ["layers/ok-identifier"]);
  });

  void it("rejects a malformed key cell with InvalidStoreKeyError instead of casting", async () => {
    const store = createPostgresStoreFromClient({ client: stubClient([["a/b"]]) });
    await assert.rejects(store.keys(storeNamespaceOf("layers")), InvalidStoreKeyError);
  });
});
