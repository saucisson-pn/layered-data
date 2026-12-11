import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

// Anchor test of the HTTP contract document (issue 08): the served
// shapes are pinned against server/openapi.yaml itself, so the contract
// document cannot drift from the code it documents. Raw-text pins keep
// the YAML quoting honest (a double-quoted "\\d" would parse to a
// literal backslash and reject every valid timestamp).

const OPENAPI = readFileSync(new URL("../../server/openapi.yaml", import.meta.url), "utf8");

void describe("openapi contract document", () => {
  void it("pins the decided_at pattern as a single-quoted working regex", () => {
    const line = OPENAPI.split("\n").find((candidate) => candidate.includes("pattern:") && candidate.includes("d{4}"));
    assert.ok(line !== undefined);
    assert.ok(line.includes("pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$'"));
    const pattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
    assert.match("2026-12-05T15:00:00.000Z", pattern);
    assert.doesNotMatch("2026-12-05 15:00:00", pattern);
  });

  void it("documents the paginated verdict listing and its error codes", () => {
    assert.ok(OPENAPI.includes("required: [verdicts, total, limit, offset]"));
    assert.ok(OPENAPI.includes("name: limit"));
    assert.ok(OPENAPI.includes("name: offset"));
    assert.ok(OPENAPI.includes("invalid-pagination"));
  });

  void it("documents the /auth/* endpoints and the 401 on protected routes", () => {
    for (const path of ["/auth/login:", "/auth/callback:", "/auth/me:", "/auth/logout:"]) {
      assert.ok(OPENAPI.includes(`  ${path}`), `missing path ${path}`);
    }
    for (const operation of ["operationId: login", "operationId: authCallback", "operationId: getAuthMe", "operationId: logout"]) {
      assert.ok(OPENAPI.includes(operation), `missing ${operation}`);
    }
    assert.ok(OPENAPI.includes("$ref: \"#/components/schemas/AuthIdentity\""));
    assert.ok(OPENAPI.includes("enum: [session, jwt, pat, access-code]"));
    assert.ok(OPENAPI.includes("unauthorized, internal"));
    // The three credential-required /auth routes, both verdict
    // operations and the two admin routes pin the 401 response of
    // issue 19; POST /api/users is public by design and pins none.
    // The two write endpoints of issue 29 add their own.
    assert.equal(OPENAPI.split('"401":').length - 1, 9);
  });

  void it("documents the write surface of issue 29 and its truthful codes", () => {
    for (const path of ["  /api/layers/{name}:", "  /api/editor-sessions/gesture:"]) {
      assert.ok(OPENAPI.includes(path), `missing path ${path}`);
    }
    for (const operation of ["operationId: publishLayer", "operationId: applyEditorGesture"]) {
      assert.ok(OPENAPI.includes(operation), `missing ${operation}`);
    }
    assert.ok(OPENAPI.includes('$ref: "#/components/schemas/SharedLayerRecord"'));
    assert.ok(OPENAPI.includes('$ref: "#/components/schemas/EditorSessionRecord"'));
    assert.ok(OPENAPI.includes("enum: [built-in-occupied, built-in-edited, source-diagnostic]"));
    for (const code of ["invalid-layer-name", "invalid-layer-source", "invalid-gesture", "session-version-conflict", "staging-refused"]) {
      assert.ok(OPENAPI.includes(code), `missing ${code}`);
    }
    // Both write endpoints sit behind the credential middleware and
    // document their 401; the built-in and ownership refusals answer
    // the same 403 code as the rest of the surface.
    const publishSection = OPENAPI.slice(OPENAPI.indexOf("  /api/layers/{name}:"), OPENAPI.indexOf("  /api/editor-sessions/gesture:"));
    assert.ok(publishSection.includes("403"));
  });

  void it("documents the user surface of issue 28 and its truthful codes", () => {
    for (const path of ["  /api/users:", "  /api/admin/users:", "  /api/admin/users/revoke:"]) {
      assert.ok(OPENAPI.includes(path), `missing path ${path}`);
    }
    for (const operation of ["operationId: createUser", "operationId: listAdminUsers", "operationId: revokeAdminUser"]) {
      assert.ok(OPENAPI.includes(operation), `missing ${operation}`);
    }
    assert.ok(OPENAPI.includes("$ref: \"#/components/schemas/UserRecord\""));
    assert.ok(OPENAPI.includes("invalid-account"));
    assert.ok(OPENAPI.includes("access-code-taken"));
    assert.ok(OPENAPI.includes("x-access-code"));
    // The consent route is public: it documents 400 and 409, never 401.
    const usersSection = OPENAPI.slice(OPENAPI.indexOf("  /api/users:"), OPENAPI.indexOf("  /api/admin/users:"));
    assert.ok(!usersSection.includes('"401":'));
  });
});
