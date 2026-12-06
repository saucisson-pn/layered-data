import { authStateFromMe, isAuthMePayload } from "../models/auth.ts";
import type { AuthState } from "../models/auth.ts";

// Port: the application asks who is signed in without knowing the
// transport. I/O lives in infrastructure, behind this interface.

/** Transport-agnostic auth probe port. */
export interface AuthProbe {
  fetchMePayload(): Promise<unknown>;
}

/** Typed error of the auth probe; the cause chain is preserved. */
export class AuthProbeError extends Error {
  /** The HTTP status of the failed answer, when known. */
  readonly status: number | undefined;

  /** @param message log message; @param options optional cause and status */
  constructor(message: string, options?: { cause?: unknown; status?: number }) {
    super(message, options);
    this.name = "AuthProbeError";
    this.status = options?.status;
  }
}

/** Fields of observeAuth. */
export interface ObserveAuthOptions {
  readonly probe: AuthProbe;
  readonly onState: (state: AuthState) => void;
  readonly onProbeError?: (error: unknown) => void;
}

/**
 * Observes the auth probe: a validated /auth/me payload becomes the
 * authenticated state, a 401 becomes anonymous (visiting the app
 * signed out is not an error), any other failure notifies onProbeError
 * and also resolves to anonymous. Returns a cancellation function.
 */
export function observeAuth(options: ObserveAuthOptions): () => void {
  let cancelled = false;
  void options.probe.fetchMePayload().then(
    (payload) => {
      if (cancelled) {
        return;
      }
      if (!isAuthMePayload(payload)) {
        options.onProbeError?.(new AuthProbeError("auth/me payload does not match the domain type"));
        options.onState({ kind: "anonymous" });
        return;
      }
      options.onState(authStateFromMe(payload));
    },
    (error: unknown) => {
      // A 401 is the signed-out answer, not a probe failure.
      if (!(error instanceof AuthProbeError && error.status === 401)) {
        options.onProbeError?.(error);
      }
      if (!cancelled) {
        options.onState({ kind: "anonymous" });
      }
    },
  );
  return () => {
    cancelled = true;
  };
}
