import { isHealthStatus } from "../models/health";
import type { HealthStatus } from "../models/health";

// Port: the application asks for a health probe without knowing the
// transport. I/O lives in infrastructure, behind this interface.
export interface HealthProbe {
  fetchHealthPayload(): Promise<unknown>;
}

export class HealthProbeError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "HealthProbeError";
  }
}

export async function probeHealth(probe: HealthProbe): Promise<HealthStatus> {
  const payload: unknown = await probe.fetchHealthPayload();
  if (!isHealthStatus(payload)) {
    throw new HealthProbeError("health payload does not match the domain type");
  }
  return payload;
}
