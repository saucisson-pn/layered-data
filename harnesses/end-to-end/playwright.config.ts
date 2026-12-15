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
// The runner is a pinned devDependency of the locked npm graph (N2
// argued evidence in the pull request): the specs typecheck inside
// the node program, and `npm ci` installs the runner in every CI
// job. The workflow sets PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD so the
// other jobs skip the browser download; this suite's own job runs
// `playwright install --with-deps chromium` explicitly.

/** The server's own loopback address and port (server/models/settings.ts defaults). */
const BASE_URL = process.env.END_TO_END_BASE_URL ?? "http://127.0.0.1:4173";

export default defineConfig({
  testDir: ".",
  // The specs are *.spec.ts on purpose: the node test chain runs
  // harnesses/**/*.test.ts, and a spec named like a unit test would
  // be collected there and fail.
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
