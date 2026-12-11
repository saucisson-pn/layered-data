import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { describe, it } from "node:test";
import { promisify } from "node:util";

const run = promisify(execFile);
const OXLINT_BIN = "node_modules/.bin/oxlint";
const NEGATIVE_FILE = "src/models/__layer_boundary_negative__.ts";

interface CommandFailure {
  code: number;
  stdout: string;
  stderr: string;
}

/** Narrows an unknown catch value to the execFile failure shape. */
function isCommandFailure(error: unknown): error is CommandFailure {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    "stdout" in error &&
    "stderr" in error
  );
}

async function runExpectingFailure(args: string[]): Promise<CommandFailure> {
  try {
    await run(OXLINT_BIN, args);
  } catch (error) {
    assert.ok(isCommandFailure(error), "expected an execFile failure shape");
    return error;
  }
  assert.fail(`expected oxlint ${args.join(" ")} to fail`);
}

// Negative test required by the issue 02 contract: it proves the
// layer-boundary rule actually fails. A domain file importing React is
// written into src/models, linted, and must be rejected with
// no-restricted-imports; the file is removed afterwards so the tracked
// tree stays clean. The positive control lints the real source tree.
void describe("Oxlint layer boundaries", () => {
  void it("rejects a React import in the domain layer", async () => {
    writeFileSync(
      NEGATIVE_FILE,
      'import { useState } from "react";\nexport const probe = useState;\n',
    );
    try {
      const failure = await runExpectingFailure([NEGATIVE_FILE]);
      assert.notEqual(failure.code, 0);
      assert.match(failure.stdout, /no-restricted-imports/);
    } finally {
      rmSync(NEGATIVE_FILE, { force: true });
    }
  });

  void it("rejects a Node import in the domain layer", async () => {
    writeFileSync(NEGATIVE_FILE, 'import { readFileSync } from "node:fs";\nexport const probe = readFileSync;\n');
    try {
      const failure = await runExpectingFailure([NEGATIVE_FILE]);
      assert.notEqual(failure.code, 0);
      assert.match(failure.stdout, /no-restricted-imports/);
    } finally {
      rmSync(NEGATIVE_FILE, { force: true });
    }
  });

  void it("accepts the clean source tree", async () => {
    // oxlint prints a summary line on success; a zero exit code is the pass.
    await run(OXLINT_BIN, ["src", "server", "harnesses"]);
  });
});
