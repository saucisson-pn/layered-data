import { describe, it } from "node:test";
import { parseDatabaseUrl } from "../../server/models/database.ts";
import { createPostgresStore } from "../../server/infrastructure/store/postgres.ts";
import { registerStoreContractTests } from "./contract.ts";

// The PostgreSQL variant of the StateStore contract (issue 06). It runs
// the whole contract against a real database when DATABASE_URL is set;
// without one the suite is skipped with this documented reason - never
// a complacent green. CI and local compose provide DATABASE_URL; plain
// local dev does not.

const DATABASE_URL = process.env.DATABASE_URL;

if (DATABASE_URL === undefined || DATABASE_URL === "") {
  void describe("StateStore contract (postgresql)", () => {
    void it.skip("skipped: DATABASE_URL is not set - the PostgreSQL variant needs a database (issue 06)", () => {});
  });
} else {
  const databaseUrl = parseDatabaseUrl(DATABASE_URL);
  registerStoreContractTests({
    factory: () => createPostgresStore({ databaseUrl }),
    expectedKind: "postgresql",
  });
}
