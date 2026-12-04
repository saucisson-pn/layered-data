import { HealthProbeError } from "../../services/health";
import type { HealthProbe } from "../../services/health";

export function createHealthClient(baseUrl: string): HealthProbe {
  return {
    async fetchHealthPayload(): Promise<unknown> {
      const response = await fetch(`${baseUrl}/api/health`, {
        headers: { accept: "application/json" },
      });
      if (!response.ok) {
        throw new HealthProbeError(`health request failed with status ${response.status}`);
      }
      const payload: unknown = await response.json();
      return payload;
    },
  };
}
