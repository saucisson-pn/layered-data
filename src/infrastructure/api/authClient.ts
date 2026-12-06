import type { BaseUrl } from "../../models/url.ts";
import { AuthProbeError } from "../../services/auth.ts";
import type { AuthProbe } from "../../services/auth.ts";

/** Path of the current-identity endpoint, shared with the server route table. */
export const AUTH_ME_ENDPOINT_PATH = "/auth/me";

/**
 * Builds the fetch-based AuthProbe against a validated base URL. The
 * sid session cookie rides along via credentials: "include" (same
 * origin); a 401 means anonymous and is reported as such, not as a
 * transport failure. Named parameters only.
 */
export function createAuthClient(options: { readonly baseUrl: BaseUrl }): AuthProbe {
  const { baseUrl } = options;
  return {
    async fetchMePayload(): Promise<unknown> {
      const response = await fetch(`${baseUrl}${AUTH_ME_ENDPOINT_PATH}`, {
        headers: { accept: "application/json" },
        credentials: "include",
      });
      if (response.status === 401) {
        throw new AuthProbeError("auth/me answered 401: anonymous", { status: 401 });
      }
      if (!response.ok) {
        throw new AuthProbeError(`auth/me request failed with status ${response.status}`, { status: response.status });
      }
      const payload: unknown = await response.json();
      return payload;
    },
  };
}
