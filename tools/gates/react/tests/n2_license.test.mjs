// Tests for the n2-license-node gate flavor (ADR-0012): the gate runs
// as a subprocess against fixture lockfiles, so these are real
// execution tests of the gate, not structural mirrors of it.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const REPOSITORY_ROOT = new URL("../../../..", import.meta.url).pathname;
const GATE = join(REPOSITORY_ROOT, "tools/gates/react/n2_license.mjs");

function runGate({ lockfile, allowlist }) {
  try {
    const output = execFileSync(
      process.execPath,
      [GATE, lockfile, allowlist],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
    return { status: 0, output };
  } catch (error) {
    return { status: error.status, output: String(error.stderr) };
  }
}

function writeFixtures({ packages, allowlistLines }) {
  const directory = mkdtempSync(join(tmpdir(), "n2-license-test-"));
  const lockfile = join(directory, "package-lock.json");
  const allowlist = join(directory, "license-allowlist.txt");
  writeFileSync(
    lockfile,
    JSON.stringify({ name: "fixture", lockfileVersion: 3, packages }),
  );
  writeFileSync(allowlist, allowlistLines.join("\n") + "\n");
  return { directory, lockfile, allowlist };
}

test("canonical SPDX casing passes against the lowercase allowlist", () => {
  const { directory, lockfile, allowlist } = writeFixtures({
    packages: {
      "": { name: "fixture", license: "MIT" },
      "node_modules/typescript": { license: "Apache-2.0" },
      "node_modules/expr": { license: "(MIT OR Apache-2.0)" },
    },
    allowlistLines: ["# comment", "mit", "apache-2.0"],
  });
  try {
    const result = runGate({ lockfile, allowlist });
    assert.equal(result.status, 0, result.output);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("a license outside the allowlist fails and names the entry", () => {
  const { directory, lockfile, allowlist } = writeFixtures({
    packages: {
      "": { name: "fixture", license: "MIT" },
      "node_modules/gpl-pkg": { license: "GPL-3.0-only" },
    },
    allowlistLines: ["mit"],
  });
  try {
    const result = runGate({ lockfile, allowlist });
    assert.equal(result.status, 1);
    assert.match(result.output, /node_modules\/gpl-pkg: gpl-3.0-only/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("the repository lockfile passes the repository allowlist", () => {
  const result = runGate({
    lockfile: join(REPOSITORY_ROOT, "package-lock.json"),
    allowlist: join(REPOSITORY_ROOT, "license-allowlist.txt"),
  });
  assert.equal(result.status, 0, result.output);
});
