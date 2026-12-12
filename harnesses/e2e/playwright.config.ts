import { defineConfig } from "@playwright/test";

// The end-to-end suite configuration (item 44): the suite drives the
// REAL built app served by the REAL Node server - no test doubles,
// the same composition root the daily runs. The webServer step
// builds the frontend then boots the server with AUTH_DISABLED=1:
// every request carries the development identity (the checker's own
// dev-local), so the authenticated surfaces (the workshop, the
// editor) are drivable in CI; the anonymous 401-login flow cannot be
// produced under that flag - it stays pinned by the unit suites and
// is stated as this suite's known limit. The health canary is the
// readiness probe the deployment itself reads.
//
// The toolchain is deliberately NOT a dependency of package.json: the
// repo's locked npm graph stays untouched (the lockfile cannot be
// regenerated in this environment), CI installs the runner with
// `npm install --no-save @playwright/test` before the run, and a
// local run does the same - the pinned floor lives in the CI job.

/** The server's own loopback address and port (server/models/settings.ts defaults). */
const BASE_URL = process.env.E2E_BASE_URL ?? "http://127.0.0.1:4173";

export default defineConfig({
  testDir: ".",
  // The e2e specs are *.spec.ts on purpose: the node test chain runs
  // harnesses/**/*.test.ts, and a spec named like a unit test would
  // fail there on the missing @playwright/test import.
  testMatch: "*.spec.ts",
  timeout: 30_000,
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: BASE_URL,
  },
  webServer: {
    command: "npm run build && npm run start",
    url: `${BASE_URL}/api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 240_000,
    stdout: "ignore",
    env: {
      AUTH_DISABLED: "1",
      HOST: "127.0.0.1",
      PORT: "4173",
    },
  },
});
