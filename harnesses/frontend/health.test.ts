import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PROBE_FAILED_CODE, isHealthStatus } from "../../src/models/health.ts";
import { parseBaseUrl } from "../../src/models/url.ts";
import { logEvent, setLogSink } from "../../src/infrastructure/logging.ts";
import type { LogCall } from "../../src/infrastructure/logging.ts";
import { HealthProbeError, observeHealth, probeHealth } from "../../src/services/health.ts";
import type { HealthProbe } from "../../src/services/health.ts";
import type { HealthStatus } from "../../src/models/health.ts";

// Anchor tests of the frontend domain and application layers: each
// assertion fails if the guarded behavior regresses. The domain guards
// also carry property-tier checks over generated inputs.

// Deterministic pseudo-random generator (LCG), so the properties are reproducible.
const LCG_MULTIPLIER = 1103515245;
const LCG_INCREMENT = 12345;
const LCG_MODULUS = 2147483648;
const PROPERTY_ITERATIONS = 200;

/** Deterministic pseudo-random generator (LCG) seeded with the given value. */
function makeRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * LCG_MULTIPLIER + LCG_INCREMENT) % LCG_MODULUS;
    return state / LCG_MODULUS;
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
    for (let index = 0; index < PROPERTY_ITERATIONS; index += 1) {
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

void describe("observeHealth", () => {
  void it("reports a good status and maps a probe failure to the stable code", async () => {
    const statuses: HealthStatus[] = [];
    const errors: unknown[] = [];
    const okProbe: HealthProbe = {
      fetchHealthPayload: () => Promise.resolve({ status: "ok", store: "memory" }),
    };
    observeHealth({ probe: okProbe, onStatus: (status) => statuses.push(status) });
    const failingProbe: HealthProbe = { fetchHealthPayload: () => Promise.reject(new Error("boom")) };
    observeHealth({
      probe: failingProbe,
      onStatus: (status) => statuses.push(status),
      onProbeError: (error) => errors.push(error),
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(statuses, [
      { status: "ok", store: "memory" },
      { status: "error", code: PROBE_FAILED_CODE },
    ]);
    assert.equal(errors.length, 1);
  });

  void it("stops reporting after cancellation", async () => {
    const statuses: HealthStatus[] = [];
    const probe: HealthProbe = {
      fetchHealthPayload: () => Promise.resolve({ status: "ok", store: "memory" }),
    };
    const cancel = observeHealth({ probe, onStatus: (status) => statuses.push(status) });
    cancel();
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(statuses, []);
  });
});

void describe("frontend logger", () => {
  void it("emits structured events with level, name and named fields through the injected sink", () => {
    const events: LogCall[] = [];
    setLogSink((call) => {
      events.push(call);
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
