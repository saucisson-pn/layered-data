import type { BaseUrl } from "../../models/url.ts";
import { HealthProbeError } from "../../services/health.ts";
import type { HealthProbe } from "../../services/health.ts";

/** Path of the health endpoint, shared with the server route table. */
export const HEALTH_ENDPOINT_PATH = "/api/health";

/**
 * Builds the fetch-based HealthProbe against a validated base URL.
 * Named parameters only: the base URL must already be a BaseUrl.
 */
export function createHealthClient(options: { readonly baseUrl: BaseUrl }): HealthProbe {
  const { baseUrl } = options;
  return {
    async fetchHealthPayload(): Promise<unknown> {
      const response = await fetch(`${baseUrl}${HEALTH_ENDPOINT_PATH}`, {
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
