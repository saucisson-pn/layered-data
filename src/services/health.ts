import { PROBE_FAILED_CODE, isHealthStatus } from "../models/health.ts";
import type { HealthStatus } from "../models/health.ts";

// Port: the application asks for a health probe without knowing the
// transport. I/O lives in infrastructure, behind this interface.

/** Transport-agnostic health probe port. */
export interface HealthProbe {
  fetchHealthPayload(): Promise<unknown>;
}

/** Typed error of the health probe; the cause chain is preserved. */
export class HealthProbeError extends Error {
  /** @param message log message; @param options optional Error cause */
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "HealthProbeError";
  }
}

/**
 * Runs the probe and narrows the raw payload to HealthStatus, throwing
 * HealthProbeError on a payload that does not match the domain type.
 */
export async function probeHealth(probe: HealthProbe): Promise<HealthStatus> {
  const payload: unknown = await probe.fetchHealthPayload();
  if (!isHealthStatus(payload)) {
    throw new HealthProbeError("health payload does not match the domain type");
  }
  return payload;
}

/** Fields of observeHealth. */
export interface ObserveHealthOptions {
  readonly probe: HealthProbe;
  readonly onStatus: (status: HealthStatus) => void;
  readonly onProbeError?: (error: unknown) => void;
}

/**
 * Observes the probe: reports each status, maps a probe failure to the
 * stable probe-failed code (after notifying onProbeError with the cause),
 * and returns a cancellation function.
 */
export function observeHealth(options: ObserveHealthOptions): () => void {
  let cancelled = false;
  void probeHealth(options.probe).then(
    (status) => {
      if (!cancelled) options.onStatus(status);
    },
    (error: unknown) => {
      options.onProbeError?.(error);
      if (!cancelled) options.onStatus({ status: "error", code: PROBE_FAILED_CODE });
    },
  );
  return () => {
    cancelled = true;
  };
}
