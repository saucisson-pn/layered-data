import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isHealthStatus } from "../../src/models/health.ts";
import { parseBaseUrl } from "../../src/models/url.ts";
import { logEvent, setLogSink } from "../../src/infrastructure/logging.ts";
import { HealthProbeError, probeHealth } from "../../src/services/health.ts";
import type { HealthProbe } from "../../src/services/health.ts";

// Anchor tests of the frontend domain and application layers: each
// assertion fails if the guarded behavior regresses. The domain guards
// also carry property-tier checks over generated inputs.

/** Deterministic pseudo-random generator (LCG), so the properties are reproducible. */
function makeRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
}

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

  void it("property: every generated valid origin round-trips through parseBaseUrl", () => {
    const random = makeRandom(42);
    for (let index = 0; index < 200; index += 1) {
      const port = 1 + Math.floor(random() * 65535);
      const host = random() < 0.5 ? "localhost" : "127.0.0.1";
      const origin = `http://${host}:${port}`;
      assert.equal(parseBaseUrl(`${origin}/some/path?q=1`), origin);
    }
  });

  void it("property: parseBaseUrl rejects every generated non-URL", () => {
    const random = makeRandom(7);
    const fragments = ["not a url", "", "http://", "://missing-scheme", "http://exa mple"];
    for (let index = 0; index < 50; index += 1) {
      const garbage = fragments[Math.floor(random() * fragments.length)] ?? "";
      assert.throws(() => parseBaseUrl(garbage));
    }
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

void describe("frontend logger", () => {
  void it("emits structured events with level, name and named fields through the injected sink", () => {
    const events: Array<{ level: string; event: string; fields: Record<string, unknown> }> = [];
    setLogSink((level, event, fields) => {
      events.push({ level, event, fields });
    });
    try {
      logEvent({ level: "ERROR", event: "health.probe.failed", fields: { cause: "boom" } });
    } finally {
      setLogSink(undefined);
    }
    assert.deepEqual(events, [
      { level: "ERROR", event: "health.probe.failed", fields: { cause: "boom" } },
    ]);
  });
});
