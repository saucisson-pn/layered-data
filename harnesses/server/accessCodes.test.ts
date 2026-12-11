import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Server } from "node:http";
import { HttpError, InvalidAccessCodeRecordError, InvalidStoreKeyError, AccessCodeTakenError } from "../../server/models/errors.ts";
import type { JsonValue } from "../../server/models/json.ts";
import type { AuthConfig } from "../../server/models/settings.ts";
import { createCredentialChecker, SHARED_CODE_IDENTITY } from "../../server/infrastructure/auth/credentials.ts";
import { hashAccessCode } from "../../server/infrastructure/auth/accessCodes.ts";
import { createSessionStore } from "../../server/infrastructure/auth/sessions.ts";
import { createAuthRoutes } from "../../server/infrastructure/routes/auth.ts";
import { createAdminRoutes, createUserHandler } from "../../server/infrastructure/routes/users.ts";
import { buildRouteTable } from "../../server/infrastructure/routes/table.ts";
import { createAppServer } from "../../server/infrastructure/server.ts";
import { createMemoryStore } from "../../server/infrastructure/store/memory.ts";
import type { StateStore } from "../../server/services/ports.ts";
import { createCodeAccount, effectiveRole, ensureAccount, listAccounts } from "../../server/services/users.ts";
import {
  ACCESS_CODES_NAMESPACE,
  ACCESS_CODE_SCHEMA_VERSION,
  accessCodeRecordToJson,
  accessCodeStoreKey,
  buildAccessCodeRecord,
  codeAccountSubject,
  parseAccessCodeRecord,
} from "../../server/models/accessCodes.ts";
import { identifierOf } from "../../server/models/store.ts";
import { parseUserRecord, userStoreKey } from "../../server/models/users.ts";

// Anchor tests of the access-code credential and the user surface
// (issue 28, ADR-0105 draft): the record contract and its loud
// rejections, the hash shape, the append-only creation semantics, the
// fourth credential in the checker (personal code, shared fallback,
// truthful 401s), the consent route, the admin gate with the
// ADMIN_SUBJECTS bootstrap override, and the on-demand account
// creation at the profile door. All over a real in-memory StateStore,
// with the route table wired exactly like the composition root.

/** A complete enabled-auth config with the issue 28 overrides unset. */
function enabledAuth(overrides: { readonly sharedAccessCode?: string; readonly adminSubjects?: readonly string[] }): AuthConfig {
  return {
    disabled: false,
    issuer: "https://idp.example",
    clientId: "web-client",
    clientSecret: "web-secret",
    apiClientId: "api-client",
    apiClientSecret: "api-secret",
    allowedAudiences: ["web-client"],
    publicBaseUrl: undefined,
    cookieSecure: false,
    sessionTtlSeconds: 3600,
    sharedAccessCode: overrides.sharedAccessCode,
    adminSubjects: overrides.adminSubjects,
  };
}

/** The known-answer vector of the hashing helper. */
const KNOWN_CODE = "layered-data-access-code";
const KNOWN_HASH = "4a0d13dd920758d828ca9accc8dcea632ba4fea401247ea59d1458ebcfd436d2";

void describe("access-code credential and user surface", () => {
  void it("touches every import once (header bisection probe)", () => {
    assert.ok(describe !== undefined);
    assert.ok(it !== undefined);
    const store: StateStore = createMemoryStore();
    assert.ok(store !== undefined);
    const config = enabledAuth({ sharedAccessCode: "s", adminSubjects: ["a"] });
    assert.equal(config.sharedAccessCode, "s");
    assert.equal(hashAccessCode({ code: KNOWN_CODE }), KNOWN_HASH);
    assert.ok(createCredentialChecker !== undefined);
    assert.ok(createSessionStore !== undefined);
    assert.ok(createAuthRoutes !== undefined);
    assert.ok(createAdminRoutes !== undefined);
    assert.ok(createUserHandler !== undefined);
    assert.ok(buildRouteTable !== undefined);
    assert.ok(createAppServer !== undefined);
    assert.ok(createCodeAccount !== undefined);
    assert.ok(effectiveRole !== undefined);
    assert.ok(ensureAccount !== undefined);
    assert.ok(listAccounts !== undefined);
    assert.ok(hashAccessCode !== undefined);
    assert.ok(parseUserRecord !== undefined);
    assert.ok(userStoreKey !== undefined);
    assert.ok(identifierOf !== undefined);
    assert.ok(parseAccessCodeRecord !== undefined);
    assert.ok(accessCodeRecordToJson !== undefined);
    assert.ok(accessCodeStoreKey !== undefined);
    assert.ok(buildAccessCodeRecord !== undefined);
    assert.ok(codeAccountSubject !== undefined);
    assert.equal(ACCESS_CODES_NAMESPACE, "access-codes");
    const record = buildAccessCodeRecord({ subject: "code-abc", issuedAt: "2026-12-11T10:00:00.000Z" });
    assert.equal(record.schemaVersion, ACCESS_CODE_SCHEMA_VERSION);
    assert.deepEqual(parseAccessCodeRecord(accessCodeRecordToJson(record)), record);
    assert.ok(HttpError !== undefined);
    assert.ok(InvalidAccessCodeRecordError !== undefined);
    assert.ok(InvalidStoreKeyError !== undefined);
    assert.ok(AccessCodeTakenError !== undefined);
    assert.ok(SHARED_CODE_IDENTITY.subject !== "");
    const typed: readonly (IncomingMessage | ServerResponse | Server)[] = [];
    assert.equal(typed.length, 0);
    const value: JsonValue = accessCodeRecordToJson(record);
    assert.ok(value !== undefined);
  });
});
