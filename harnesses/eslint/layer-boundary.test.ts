import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";

// Negative test of the mechanical layer boundary (issue 02): a domain
// file importing React, Node and an outward layer MUST fail lint. The
// fixture is written into the real src/domain/ so the real
// eslint.config.js rules apply to it, then removed.

const REPOSITORY_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const FIXTURE = join(REPOSITORY_ROOT, "src/domain/__layer_boundary_negative__.ts");
const FIXTURE_SOURCE = `import { useState } from "react";
import { readFileSync } from "node:fs";
import { parseStoreKey } from "../application/store.ts";

export function fixture(): string {
  const [state] = useState(0);
  const parsed = parseStoreKey("k");
  return readFileSync(String(state), "utf8") + (parsed.ok ? "ok" : "err");
}
`;

async function lintFiles(patterns: string[]) {
  const eslint = new ESLint({ cwd: REPOSITORY_ROOT });
  return eslint.lintFiles(patterns);
}

void test("the domain layer boundary fails on React, Node and outward imports", async () => {
  writeFileSync(FIXTURE, FIXTURE_SOURCE);
  try {
    const results = await lintFiles(["src/domain/__layer_boundary_negative__.ts"]);
    assert.equal(results.length, 1);
    const messages = results[0]?.messages ?? [];
    const restricted = messages.filter((message) => message.ruleId === "no-restricted-imports");
    assert.ok(
      restricted.some((message) => message.message.includes("cannot import React")),
      `expected a React boundary error, got: ${JSON.stringify(messages)}`,
    );
    assert.ok(
      restricted.some((message) => message.message.includes("without Node types")),
      `expected a Node boundary error, got: ${JSON.stringify(messages)}`,
    );
    assert.ok(
      restricted.some((message) => message.message.includes("nothing outside itself")),
      `expected an outward-import boundary error, got: ${JSON.stringify(messages)}`,
    );
  } finally {
    rmSync(FIXTURE, { force: true });
  }
});

void test("the real domain sources pass the layer boundary", async () => {
  const results = await lintFiles(["src/domain"]);
  const errors = results.flatMap((result) => result.messages);
  assert.deepEqual(errors, []);
});
