import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { InvalidConfigError } from "../../server/models/errors.ts";
import { DEFAULT_HOST, DEFAULT_PORT, hostAddress, loadConfig } from "../../server/models/settings.ts";

// Anchor tests of the pure settings domain: defaults, overrides and
// the typed error on an invalid PORT/HOST.

void describe("server settings", () => {
  void it("applies the loopback defaults", () => {
    const config = loadConfig({ env: {}, defaults: { staticRoot: "/dist" } });
    assert.equal(config.host, DEFAULT_HOST);
    assert.equal(config.port, DEFAULT_PORT);
    assert.equal(config.staticRoot, "/dist");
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
