import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  checkJsxBalance,
  checkRootWhitelist,
  checkStructure,
} from "./check.ts";

const REPOSITORY_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

void test("the repository tree passes every structure check", () => {
  assert.deepEqual(checkStructure({ repositoryRoot: REPOSITORY_ROOT }), []);
});

void test("an unlisted top-level entry is a root-whitelist violation", () => {
  const violations = checkRootWhitelist({
    actualRoots: ["src", "server", "bogus"],
    allowedRoots: ["src", "server"],
  });
  assert.equal(violations.length, 1);
  const violation = violations[0];
  assert.ok(violation !== undefined);
  assert.equal(violation.check, "root-whitelist");
  assert.equal(violation.file, "bogus");
});

void test("JSX in a .ts file and JSX-less .tsx are jsx-balance violations", () => {
  const violations = checkJsxBalance([
    { path: "component.ts", text: "export const view = <div />;\n" },
    { path: "plain.tsx", text: "export const value = 1;\n" },
    { path: "real.tsx", text: "export const view = <main />;\n" },
    { path: "logic.ts", text: "export const value = 1;\n" },
  ]);
  assert.deepEqual(
    violations.map((violation) => violation.file).sort(),
    ["component.ts", "plain.tsx"],
  );
  for (const violation of violations) {
    assert.equal(violation.check, "jsx-balance");
  }
});
