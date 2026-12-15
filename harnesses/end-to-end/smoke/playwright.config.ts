import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";

// Smoke configuration of the runner-admission execution test (N2):
// one probe spec, no browser fixture, no webServer. It proves the
// pinned @playwright/test binary itself executes - discovery,
// transform, runner, reporter - without downloading a browser, so
// the node test chain can run it in every CI verify job.

/** Scratch output directory: the smoke run never writes into the repo. */
const OUTPUT_DIR = join(tmpdir(), "layered-data-runner-smoke");

export default defineConfig({
  testDir: ".",
  // The probe suffix keeps both collectors away: the main end-to-end
  // suite matches *.spec.ts, the node test chain matches *.test.ts.
  testMatch: "*.probe.ts",
  timeout: 30_000,
  workers: 1,
  reporter: "list",
  outputDir: OUTPUT_DIR,
});
