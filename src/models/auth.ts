// Domain model of the UI auth state (issue 20): what the header login
// panel knows about the current session. The domain layer imports
// nothing from the application: no React, no fetch.

/** The /auth/me answer of the server, as validated at the boundary. */
export interface AuthMePayload {
  readonly subject: string;
  readonly name: string | null;
  readonly email: string | null;
  readonly via: "session" | "jwt" | "pat";
}

/** Type guard narrowing an unknown value to AuthMePayload. */
export function isAuthMePayload(value: unknown): value is AuthMePayload {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.subject === "string" &&
    (typeof record.name === "string" || record.name === null) &&
    (typeof record.email === "string" || record.email === null) &&
    (record.via === "session" || record.via === "jwt" || record.via === "pat")
  );
}

/** What the login panel knows about the current session. */
export type AuthState =
  | { readonly kind: "loading" }
  | { readonly kind: "anonymous" }
  | { readonly kind: "authenticated"; readonly subject: string; readonly name: string | undefined };

/** Maps a validated /auth/me payload to the authenticated state. */
export function authStateFromMe(payload: AuthMePayload): AuthState {
  return { kind: "authenticated", subject: payload.subject, name: payload.name ?? undefined };
}
