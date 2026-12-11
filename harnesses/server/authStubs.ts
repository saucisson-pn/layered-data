import type { AuthConfig } from "../../server/models/settings.ts";
import { createCredentialChecker } from "../../server/infrastructure/auth/credentials.ts";
import type { CredentialChecker } from "../../server/infrastructure/auth/credentials.ts";
import { createSessionStore } from "../../server/infrastructure/auth/sessions.ts";
import { createMemoryStore } from "../../server/infrastructure/store/memory.ts";
import type { StateStore } from "../../server/services/ports.ts";

// Test doubles of the auth stack (issue 18/19): a disabled auth config,
// a session store over a fresh in-memory store, and the credential
// checker that resolves to the development identity, so harnesses can
// build the route table exactly like the composition root.

/** The auth config of AUTH_DISABLED=1 local development. */
export const DISABLED_AUTH: AuthConfig = {
  disabled: true,
  issuer: undefined,
  clientId: undefined,
  clientSecret: undefined,
  apiClientId: undefined,
  apiClientSecret: undefined,
  allowedAudiences: [],
  publicBaseUrl: undefined,
  cookieSecure: false,
  sessionTtlSeconds: 86400,
  sharedAccessCode: undefined,
  adminSubjects: undefined,
};

/** Fields of testAuthDeps. */
export interface TestAuthDepsOptions {
  readonly store?: StateStore;
}

/** The auth dependencies for harnesses: disabled config + dev checker. */
export function testAuthDeps(options: TestAuthDepsOptions = {}): {
  readonly store: StateStore;
  readonly auth: AuthConfig;
  readonly checker: CredentialChecker;
  readonly authRoutes: { readonly sessions: ReturnType<typeof createSessionStore> };
} {
  const store = options.store ?? createMemoryStore();
  const sessions = createSessionStore({ store, ttlSeconds: DISABLED_AUTH.sessionTtlSeconds });
  const checker = createCredentialChecker({ config: DISABLED_AUTH, store, sessions });
  return { store, auth: DISABLED_AUTH, checker, authRoutes: { sessions } };
}
