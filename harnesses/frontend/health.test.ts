import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isHealthStatus } from "../../src/models/health.ts";
import { parseBaseUrl } from "../../src/models/url.ts";
import { HealthProbeError, probeHealth } from "../../src/services/health.ts";
import type { HealthProbe } from "../../src/services/health.ts";

// Anchor tests of the frontend domain and application layers: each
// assertion fails if the guarded behavior regresses.

void describe("health domain model", () => {
  void it("accepts a well-formed ok payload", () => {
    assert.equal(isHealthStatus({ status: "ok", store: "memory" }), true);
    assert.equal(isHealthStatus({ status: "ok", store: "postgresql" }), true);
  });

  void it("accepts an error payload carrying a stable code", () => {
    assert.equal(isHealthStatus({ status: "error", code: "probe-failed" }), true);
  });

  void it("rejects bare message strings and malformed payloads", () => {
    assert.equal(isHealthStatus({ status: "error", message: "probe failed" }), false);
    assert.equal(isHealthStatus({ status: "ok", store: "redis" }), false);
    assert.equal(isHealthStatus("ok"), false);
    assert.equal(isHealthStatus(null), false);
  });

  void it("parses a valid origin into a BaseUrl and rejects garbage", () => {
    assert.equal(parseBaseUrl("http://localhost:4173/app"), "http://localhost:4173");
    assert.throws(() => parseBaseUrl("not a url"));
  });
});

void describe("probeHealth", () => {
  void it("returns the payload when it matches the domain type", async () => {
    const probe: HealthProbe = {
      fetchHealthPayload: () => Promise.resolve({ status: "ok", store: "memory" }),
    };
    assert.deepEqual(await probeHealth(probe), { status: "ok", store: "memory" });
  });

  void it("throws HealthProbeError on a non-matching payload", async () => {
    const probe: HealthProbe = { fetchHealthPayload: () => Promise.resolve({ nope: true }) };
    await assert.rejects(() => probeHealth(probe), HealthProbeError);
  });
});
