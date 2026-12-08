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
    assert.ok(OPENAPI.includes("enum: [session, jwt, pat]"));
    assert.ok(OPENAPI.includes("unauthorized, internal"));
    // The three credential-required /auth routes, both verdict
    // operations and the three layer routes of issue 23 pin the 401
    // response of issue 19.
    assert.equal(OPENAPI.split('"401":').length - 1, 8);
  });

  void it("documents the layer API of issue 23 and its truthful codes", () => {
    for (const path of ["/api/whoami:", "/api/layers:", "/api/layers/{name}:"]) {
      assert.ok(OPENAPI.includes(`  ${path}`), `missing path ${path}`);
    }
    for (const operation of ["operationId: getWhoami", "operationId: listLayers", "operationId: getLayer"]) {
      assert.ok(OPENAPI.includes(operation), `missing ${operation}`);
    }
    assert.ok(OPENAPI.includes("required: [name, builtIn, source]"));
    assert.ok(OPENAPI.includes("invalid-layer-name, unknown-layer"));
  });
});
