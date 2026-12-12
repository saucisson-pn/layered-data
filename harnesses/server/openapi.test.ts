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
    assert.ok(OPENAPI.includes("unauthorized, rate-limited, internal"));
    // The three credential-required /auth routes, both verdict
    // operations, the two admin routes, the two write endpoints, the
    // three cross-user routes of issue 31 and the two issue-36 doors
    // pin the 401 response; POST /api/users is public by design and
    // pins none.
    assert.equal(OPENAPI.split('"401":').length - 1, 22);
  });

  void it("documents the write surface of issues 29 and 30 and its truthful codes", () => {
    for (const path of ["  /api/layers/{owner}/{name}:", "  /api/editor-sessions/gesture:"]) {
      assert.ok(OPENAPI.includes(path), `missing path ${path}`);
    }
    for (const operation of ["operationId: publishLayer", "operationId: applyEditorGesture"]) {
      assert.ok(OPENAPI.includes(operation), `missing ${operation}`);
    }
    assert.ok(OPENAPI.includes('$ref: "#/components/schemas/SharedLayerRecord"'));
    assert.ok(OPENAPI.includes('$ref: "#/components/schemas/EditorSessionRecord"'));
    assert.ok(OPENAPI.includes("enum: [built-in-occupied, built-in-edited, namespace-refused, source-diagnostic, version-conflict, major-cycle, drift, formalism-frozen]"));
    for (const code of ["invalid-layer-name", "invalid-layer-source", "invalid-gesture", "session-version-conflict", "staging-refused", "namespace-refused"]) {
      assert.ok(OPENAPI.includes(code), `missing ${code}`);
    }
    // The assembly verdicts of issue 34 (ADR-0108 draft rules 3 to 5)
    // travel the same component: the diamond names the formalism,
    // the majors and both diamond paths; the cycle carries its label
    // chain; the drift names both fingerprints.
    for (const field of ["formalism:", "majors:", "paths:", "path:", "assembly:", "dependency:", "previous_fingerprint:", "current_fingerprint:"]) {
      assert.ok(OPENAPI.includes(field), `missing ${field}`);
    }
    // The draft status of the published formalism (issue 30) is part
    // of the record contract; the freeze of issue 36 adds the frozen
    // status beside it.
    assert.ok(OPENAPI.includes("enum: [draft, frozen]"));
    // Both write endpoints sit behind the credential middleware and
    // document their 401; the namespace and ownership refusals answer
    // the same 403 code as the rest of the surface.
    const publishSection = OPENAPI.slice(OPENAPI.indexOf("  /api/layers/{owner}/{name}:"), OPENAPI.indexOf("  /api/editor-sessions/gesture:"));
    assert.ok(publishSection.includes("403"));
    assert.ok(OPENAPI.includes("unauthorized, rate-limited, internal"));
    // Same global count as above: 22 pinned 401 responses in total.
    assert.equal(OPENAPI.split('"401":').length - 1, 22);
  });

  void it("documents the cross-user surface of issue 31 and its no-leak codes", () => {
    for (const path of ["  /api/shared-layers:", "  /api/layers/{owner}/{name}/visibility:"]) {
      assert.ok(OPENAPI.includes(path), `missing path ${path}`);
    }
    for (const operation of ["operationId: getUserLayer", "operationId: listSharedLayers", "operationId: setLayerVisibility"]) {
      assert.ok(OPENAPI.includes(operation), `missing ${operation}`);
    }
    // The cross-user payloads never carry the owner subject; the wire
    // shape is its own component (ADR-0107 draft).
    assert.ok(OPENAPI.includes('$ref: "#/components/schemas/SharedLayerWire"'));
    assert.ok(OPENAPI.includes("required: [schema_version, name, status, visibility, source, updated_at]"));
    assert.ok(OPENAPI.includes("required: [layers, total, limit, offset]"));
    // The visibility field and its mover: private by default, enum
    // pinned, older records read as private.
    assert.ok(OPENAPI.includes("enum: [private, public]"));
    assert.ok(OPENAPI.includes("invalid-visibility"));
    // A private formalism of another account answers 404, never 403:
    // the read operation documents no 403 response at all.
    const pathIndex = OPENAPI.indexOf("  /api/layers/{owner}/{name}:");
    const readSection = OPENAPI.slice(pathIndex, OPENAPI.indexOf("    put:", pathIndex));
    assert.ok(!readSection.includes('"403":'));
    // The schema moved to version 3: version 2 reads as private.
    assert.ok(OPENAPI.includes("enum: [3]"));
    assert.ok(OPENAPI.includes("version 2 is the pre-visibility shape of issue 30, read as private"));
  });

  void it("documents the freeze and fork surface of issue 36 and the version record", () => {
    for (const path of ["  /api/layers/{owner}/{name}/freeze:", "  /api/layers/{owner}/{name}/fork:"]) {
      assert.ok(OPENAPI.includes(path), `missing path ${path}`);
    }
    for (const operation of ["operationId: freezeFormalism", "operationId: forkFormalism"]) {
      assert.ok(OPENAPI.includes(operation), `missing ${operation}`);
    }
    // The freeze's 200 answers the immutable version record; the
    // fork's answers the reopened record in its full shape.
    assert.ok(OPENAPI.includes('$ref: "#/components/schemas/FormalismVersionRecord"'));
    assert.ok(OPENAPI.includes("required: [schema_version, name, semver, status, source, frozen_at, dump_fingerprint]"));
    assert.ok(OPENAPI.includes("enum: [frozen]"));
    // The refusal travels the protocol's own vocabulary, never a bare
    // status: the frozen verdict joins the staging enum and the fork
    // aimed at a draft names its conflict.
    assert.ok(OPENAPI.includes("formalism-frozen"));
    assert.ok(OPENAPI.includes("formalism-not-frozen"));
    const freezeSection = OPENAPI.slice(
      OPENAPI.indexOf("  /api/layers/{owner}/{name}/freeze:"),
      OPENAPI.indexOf("  /api/layers/{owner}/{name}/fork:"),
    );
    assert.ok(freezeSection.includes("422"));
    assert.ok(freezeSection.includes("$ref: \"#/components/schemas/StagingVerdict\""));
    const forkSection = OPENAPI.slice(
      OPENAPI.indexOf("  /api/layers/{owner}/{name}/fork:"),
      OPENAPI.indexOf("  /api/editor-sessions/gesture:"),
    );
    assert.ok(forkSection.includes("409"));
    assert.ok(forkSection.includes("$ref: \"#/components/schemas/SharedLayerRecord\""));
  });

  void it("documents the model-editor session doors of issue 41", () => {
    for (const operation of ["operationId: resumeModelEditorSession", "operationId: saveModelEditorSession", "operationId: closeModelEditorSession"]) {
      assert.ok(OPENAPI.includes(operation), `missing ${operation}`);
    }
    assert.ok(OPENAPI.includes('  /api/model-editor-session:'));
    assert.ok(OPENAPI.includes('$ref: "#/components/schemas/ModelEditorSessionRecord"'));
    assert.ok(OPENAPI.includes("invalid-editor-session"));
    assert.ok(OPENAPI.includes("editor-session-conflict"));
    const sessionSection = OPENAPI.slice(OPENAPI.indexOf("  /api/model-editor-session:"), OPENAPI.indexOf("  /api/layers/{owner}/{name}/freeze:"));
    assert.ok(sessionSection.includes('"409"'));
    assert.ok(sessionSection.includes('"404"'));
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

  void it("documents the 429 rate limit and its Retry-After on both verdict operations", () => {
    // Issue 25: the two /api/review-verdicts operations answer a typed
    // 429 rate-limited with a Retry-After header in seconds.
    assert.equal(OPENAPI.split('"429":').length - 1, 2);
    assert.ok(OPENAPI.includes("Retry-After:"));
    assert.ok(OPENAPI.includes("rate-limited"));
  });
});
