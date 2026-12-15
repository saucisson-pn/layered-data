import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// N2 execution test of the admitted dependency (issue 44): the
// pinned Playwright runner really executes. This spawns the runner's
// own CLI over the browserless smoke probe and requires a green
// run. The node test chain collects it (harnesses/**/*.test.ts),
// so every CI verify job executes the admitted binary - not only the
// browser suite.

/** Repository root, so the test runs from any current directory. */
const REPOSITORY_ROOT = fileURLToPath(new URL("../../", import.meta.url));
/** The runner's own CLI entry, installed by npm ci from the locked graph. */
const RUNNER_CLI = "node_modules/playwright/cli.js";
/** The smoke configuration: one browserless probe spec. */
const SMOKE_CONFIG = "harnesses/end-to-end/smoke/playwright.config.ts";

test("the pinned @playwright/test runner executes the smoke probe", () => {
  const output = execFileSync(process.execPath, [RUNNER_CLI, "test", "--config", SMOKE_CONFIG], {
    cwd: REPOSITORY_ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  assert.match(output, /1 passed/);
});
