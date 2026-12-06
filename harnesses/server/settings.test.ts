import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { InvalidConfigError, MissingConfigError } from "../../server/models/errors.ts";
import { DEFAULT_HOST, DEFAULT_PORT, hostAddress, loadConfig } from "../../server/models/settings.ts";

// Anchor tests of the pure settings domain: defaults, overrides, the
// typed error on an invalid PORT/HOST, and the DATABASE_URL selection
// rule of issue 06 (optional locally, required in production).

void describe("server settings", () => {
  void it("applies the loopback defaults", () => {
    const config = loadConfig({ env: {}, defaults: { staticRoot: "/dist" } });
    assert.equal(config.host, DEFAULT_HOST);
    assert.equal(config.port, DEFAULT_PORT);
    assert.equal(config.staticRoot, "/dist");
    assert.equal(config.databaseUrl, undefined);
  });

  void it("honours valid overrides", () => {
    const config = loadConfig({
      env: { HOST: "0.0.0.0", PORT: "8080", STATIC_ROOT: "/srv" },
      defaults: { staticRoot: "/dist" },
    });
    assert.equal(config.host, "0.0.0.0");
    assert.equal(config.port, 8080);
    assert.equal(config.staticRoot, "/srv");
  });

  void it("throws a typed InvalidConfigError on a bad PORT", () => {
    assert.throws(
      () => loadConfig({ env: { PORT: "not-a-port" }, defaults: { staticRoot: "/dist" } }),
      InvalidConfigError,
    );
    assert.throws(
      () => loadConfig({ env: { PORT: "70000" }, defaults: { staticRoot: "/dist" } }),
      InvalidConfigError,
    );
    // parseInt would silently truncate these; the digits-only parse must reject them.
    assert.throws(
      () => loadConfig({ env: { PORT: "8080abc" }, defaults: { staticRoot: "/dist" } }),
      InvalidConfigError,
    );
    assert.throws(
      () => loadConfig({ env: { PORT: "5e2" }, defaults: { staticRoot: "/dist" } }),
      InvalidConfigError,
    );
  });

  void it("rejects an empty host at the boundary", () => {
    assert.throws(() => hostAddress("   "), InvalidConfigError);
    assert.equal(hostAddress("127.0.0.1"), "127.0.0.1");
  });

  void it("parses a valid DATABASE_URL override", () => {
    const config = loadConfig({
      env: { DATABASE_URL: "postgresql://layered_data:secret@postgres:5432/layered_data?sslmode=require" },
      defaults: { staticRoot: "/dist" },
    });
    assert.equal(config.databaseUrl?.host, "postgres");
    assert.equal(config.databaseUrl?.port, 5432);
    assert.equal(config.databaseUrl?.database, "layered_data");
    assert.equal(config.databaseUrl?.user, "layered_data");
    assert.equal(config.databaseUrl?.sslMode, "require");
  });

  void it("rejects a malformed DATABASE_URL with a typed error", () => {
    assert.throws(
      () => loadConfig({ env: { DATABASE_URL: "http://example/db" }, defaults: { staticRoot: "/dist" } }),
      InvalidConfigError,
    );
  });

  void it("requires DATABASE_URL when NODE_ENV=production (the deployed daily is durable)", () => {
    assert.throws(
      () => loadConfig({ env: { NODE_ENV: "production" }, defaults: { staticRoot: "/dist" } }),
      MissingConfigError,
    );
    const config = loadConfig({
      env: { NODE_ENV: "production", DATABASE_URL: "postgresql://u:p@127.0.0.1:5432/db" },
      defaults: { staticRoot: "/dist" },
    });
    assert.equal(config.databaseUrl?.database, "db");
  });

  void it("defaults the daily-review flag off and parses the strict 0/1 override", () => {
    assert.equal(loadConfig({ env: {}, defaults: { staticRoot: "/dist" } }).dailyReviewEnabled, false);
    assert.equal(
      loadConfig({ env: { DAILY_REVIEW_ENABLED: "0" }, defaults: { staticRoot: "/dist" } }).dailyReviewEnabled,
      false,
    );
    assert.equal(
      loadConfig({ env: { DAILY_REVIEW_ENABLED: "1" }, defaults: { staticRoot: "/dist" } }).dailyReviewEnabled,
      true,
    );
    for (const bad of ["yes", "true", "2", ""]) {
      assert.throws(
        () => loadConfig({ env: { DAILY_REVIEW_ENABLED: bad }, defaults: { staticRoot: "/dist" } }),
        InvalidConfigError,
      );
    }
  });
});
