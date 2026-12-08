import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { InvalidConfigError, MissingConfigError } from "../../server/models/errors.ts";
import { DEFAULT_HOST, DEFAULT_PORT, hostAddress, loadConfig } from "../../server/models/settings.ts";

// Anchor tests of the pure settings domain: defaults, overrides, the
// typed error on an invalid PORT/HOST, and the DATABASE_URL selection
// rule of issue 06 (optional locally, required in production).

/** A complete valid AUTH_* environment for the enabled-auth tests. */
const AUTH_ENV = {
  AUTH_ISSUER: "https://auth.example.fr",
  AUTH_CLIENT_ID: "web-client",
  AUTH_CLIENT_SECRET: "web-secret",
  AUTH_API_CLIENT_ID: "api-client",
  AUTH_API_CLIENT_SECRET: "api-secret",
} as const;

void describe("server settings", () => {
  void it("applies the loopback defaults", () => {
    const config = loadConfig({ env: { AUTH_DISABLED: "1" }, defaults: { staticRoot: "/dist", corpusRoot: "/corpus" } });
    assert.equal(config.host, DEFAULT_HOST);
    assert.equal(config.port, DEFAULT_PORT);
    assert.equal(config.staticRoot, "/dist");
    assert.equal(config.corpusRoot, "/corpus");
    assert.equal(config.databaseUrl, undefined);
  });

  void it("honours valid overrides", () => {
    const config = loadConfig({
      env: { AUTH_DISABLED: "1", HOST: "0.0.0.0", PORT: "8080", STATIC_ROOT: "/srv", CORPUS_ROOT: "/layers" },
      defaults: { staticRoot: "/dist", corpusRoot: "/corpus" },
    });
    assert.equal(config.host, "0.0.0.0");
    assert.equal(config.port, 8080);
    assert.equal(config.staticRoot, "/srv");
    assert.equal(config.corpusRoot, "/layers");
  });

  void it("throws a typed InvalidConfigError on a bad PORT", () => {
    assert.throws(
      () => loadConfig({ env: { AUTH_DISABLED: "1", PORT: "not-a-port" }, defaults: { staticRoot: "/dist", corpusRoot: "/corpus" } }),
      InvalidConfigError,
    );
    assert.throws(
      () => loadConfig({ env: { AUTH_DISABLED: "1", PORT: "70000" }, defaults: { staticRoot: "/dist", corpusRoot: "/corpus" } }),
      InvalidConfigError,
    );
    // parseInt would silently truncate these; the digits-only parse must reject them.
    assert.throws(
      () => loadConfig({ env: { AUTH_DISABLED: "1", PORT: "8080abc" }, defaults: { staticRoot: "/dist", corpusRoot: "/corpus" } }),
      InvalidConfigError,
    );
    assert.throws(
      () => loadConfig({ env: { AUTH_DISABLED: "1", PORT: "5e2" }, defaults: { staticRoot: "/dist", corpusRoot: "/corpus" } }),
      InvalidConfigError,
    );
  });

  void it("rejects an empty host at the boundary", () => {
    assert.throws(() => hostAddress("   "), InvalidConfigError);
    assert.equal(hostAddress("127.0.0.1"), "127.0.0.1");
  });

  void it("parses a valid DATABASE_URL override", () => {
    const config = loadConfig({
      env: { AUTH_DISABLED: "1", DATABASE_URL: "postgresql://layered_data:secret@postgres:5432/layered_data?sslmode=require" },
      defaults: { staticRoot: "/dist", corpusRoot: "/corpus" },
    });
    assert.equal(config.databaseUrl?.host, "postgres");
    assert.equal(config.databaseUrl?.port, 5432);
    assert.equal(config.databaseUrl?.database, "layered_data");
    assert.equal(config.databaseUrl?.user, "layered_data");
    assert.equal(config.databaseUrl?.sslMode, "require");
  });

  void it("rejects a malformed DATABASE_URL with a typed error", () => {
    assert.throws(
      () => loadConfig({ env: { AUTH_DISABLED: "1", DATABASE_URL: "http://example/db" }, defaults: { staticRoot: "/dist", corpusRoot: "/corpus" } }),
      InvalidConfigError,
    );
  });

  void it("requires DATABASE_URL when NODE_ENV=production (the deployed daily is durable)", () => {
    assert.throws(
      () => loadConfig({ env: { ...AUTH_ENV, NODE_ENV: "production" }, defaults: { staticRoot: "/dist", corpusRoot: "/corpus" } }),
      (error: unknown) => error instanceof MissingConfigError && error.message.includes("DATABASE_URL"),
    );
    const config = loadConfig({
      env: { ...AUTH_ENV, NODE_ENV: "production", DATABASE_URL: "postgresql://u:p@127.0.0.1:5432/db" },
      defaults: { staticRoot: "/dist", corpusRoot: "/corpus" },
    });
    assert.equal(config.databaseUrl?.database, "db");
  });

  void it("defaults the daily-review flag off and parses the strict 0/1 override", () => {
    assert.equal(loadConfig({ env: { AUTH_DISABLED: "1" }, defaults: { staticRoot: "/dist", corpusRoot: "/corpus" } }).dailyReviewEnabled, false);
    assert.equal(
      loadConfig({ env: { AUTH_DISABLED: "1", DAILY_REVIEW_ENABLED: "0" }, defaults: { staticRoot: "/dist", corpusRoot: "/corpus" } }).dailyReviewEnabled,
      false,
    );
    assert.equal(
      loadConfig({ env: { AUTH_DISABLED: "1", DAILY_REVIEW_ENABLED: "1" }, defaults: { staticRoot: "/dist", corpusRoot: "/corpus" } }).dailyReviewEnabled,
      true,
    );
    for (const bad of ["yes", "true", "2", ""]) {
      assert.throws(
        () => loadConfig({ env: { AUTH_DISABLED: "1", DAILY_REVIEW_ENABLED: bad }, defaults: { staticRoot: "/dist", corpusRoot: "/corpus" } }),
        InvalidConfigError,
      );
    }
  });
});

void describe("auth config", () => {
  void it("refuses AUTH_DISABLED=1 in production (the deployed daily is never unauthenticated)", () => {
    assert.throws(
      () =>
        loadConfig({
          env: { AUTH_DISABLED: "1", NODE_ENV: "production", DATABASE_URL: "postgresql://u:p@127.0.0.1:5432/db" },
          defaults: { staticRoot: "/dist", corpusRoot: "/corpus" },
        }),
      (error: unknown) => error instanceof MissingConfigError && error.message.includes("AUTH_DISABLED"),
    );
  });

  void it("defaults to auth enabled and requires the issuer and client credentials", () => {
    assert.throws(() => loadConfig({ env: {}, defaults: { staticRoot: "/dist", corpusRoot: "/corpus" } }), MissingConfigError);
    assert.throws(
      () => loadConfig({ env: { AUTH_ISSUER: "http://insecure.example" }, defaults: { staticRoot: "/dist", corpusRoot: "/corpus" } }),
      InvalidConfigError,
    );
    assert.throws(
      () => loadConfig({ env: { AUTH_ISSUER: "https://auth.example.fr" }, defaults: { staticRoot: "/dist", corpusRoot: "/corpus" } }),
      MissingConfigError,
    );
  });

  void it("parses a full auth block with the default audiences and cookie rules", () => {
    const config = loadConfig({ env: { ...AUTH_ENV }, defaults: { staticRoot: "/dist", corpusRoot: "/corpus" } });
    assert.equal(config.auth.disabled, false);
    assert.equal(config.auth.issuer, "https://auth.example.fr");
    assert.deepEqual(config.auth.allowedAudiences, ["web-client", "api-client"]);
    assert.equal(config.auth.cookieSecure, false);
    assert.equal(config.auth.sessionTtlSeconds, 86400);
    const prod = loadConfig({ env: { ...AUTH_ENV, NODE_ENV: "production", DATABASE_URL: "postgresql://u:p@127.0.0.1:5432/db" }, defaults: { staticRoot: "/dist", corpusRoot: "/corpus" } });
    assert.equal(prod.auth.cookieSecure, true);
    const custom = loadConfig({
      env: { ...AUTH_ENV, AUTH_ALLOWED_AUDIENCES: "aud1, aud2", AUTH_SESSION_TTL_SECONDS: "3600", AUTH_COOKIE_SECURE: "1" },
      defaults: { staticRoot: "/dist", corpusRoot: "/corpus" },
    });
    assert.deepEqual(custom.auth.allowedAudiences, ["aud1", "aud2"]);
    assert.equal(custom.auth.sessionTtlSeconds, 3600);
    assert.equal(custom.auth.cookieSecure, true);
  });

  void it("accepts AUTH_DISABLED=1 outside production with an empty auth block", () => {
    const config = loadConfig({ env: { AUTH_DISABLED: "1" }, defaults: { staticRoot: "/dist", corpusRoot: "/corpus" } });
    assert.equal(config.auth.disabled, true);
    assert.equal(config.auth.issuer, undefined);
  });
});
