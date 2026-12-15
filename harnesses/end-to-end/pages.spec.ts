import { test, expect } from "@playwright/test";

// The pages suite (item 44): every route of the menu renders its
// own page, exactly one nav entry carries aria-current="page" (the
// route's own truth, not a copy), the console stays clean (a page
// that throws in the browser is broken whatever its markup says),
// and the cold load stays inside the declared budget. The load
// budget is the end-to-end half of item 43: the byte budget is measured by
// the bundle check after the build, the time budget here - both
// asserted, neither estimated.

/** The declared load budget: cold navigation to load event, CI runner included. */
const LOAD_BUDGET_MS = 5_000;

/** Every route of the menu with the testid its page renders and its active nav entry (the landing carries none - item 38's rule). */
const ROUTES: ReadonlyArray<{ readonly path: string; readonly testId: string; readonly activeEntry: string | null }> = [
  { path: "/", testId: "landing-page", activeEntry: null },
  { path: "/hierarchy", testId: "hierarchy-page", activeEntry: "/hierarchy" },
  { path: "/formalisms", testId: "formalisms-page", activeEntry: "/formalisms" },
  { path: "/filiation", testId: "filiation-page", activeEntry: "/filiation" },
  { path: "/tutorial", testId: "tutorial-page", activeEntry: "/tutorial" },
  { path: "/views", testId: "views-page", activeEntry: "/views" },
  { path: "/install", testId: "install-page", activeEntry: "/install" },
  { path: "/workshop", testId: "workshop-page", activeEntry: "/workshop" },
  { path: "/editor", testId: "editor-page", activeEntry: "/editor" },
];

/**
 * Wires the console listeners of one page; returns the collected
 * script-caused errors. The browser's own network status lines
 * ("Failed to load resource: ... 404") are excluded: the server's
 * truthful non-2xx statuses ARE the protocol (the editor resume's
 * 404 is its honest "nothing to resume"), pinned by the http wire
 * suites - what this suite asserts is that the PAGE's own scripts
 * never throw and never log an error.
 */
function collectConsoleErrors(page: import("@playwright/test").Page): () => string[] {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) {
      errors.push(`console.error: ${message.text()}`);
    }
  });
  page.on("pageerror", (error) => {
    errors.push(`pageerror: ${String(error)}`);
  });
  return () => errors;
}

for (const route of ROUTES) {
  test(`the ${route.path} route renders its page, one current entry, a clean console, inside the budget`, async ({ page }) => {
    const consoleErrors = collectConsoleErrors(page);
    const startedAt = Date.now();
    await page.goto(route.path, { waitUntil: "load" });
    const loadMs = Date.now() - startedAt;
    await expect(page.getByTestId(route.testId)).toBeVisible();
    // Exactly the route's own nav entries are current: one on the
    // public pages and the work tabs, none on the landing (item 38's
    // rule - no entry is active outside the routable set).
    const current = page.locator('.page-shell__nav-link[aria-current="page"]');
    if (route.activeEntry === null) {
      await expect(current).toHaveCount(0);
    } else {
      await expect(current).toHaveCount(1);
      await expect(current).toHaveAttribute("href", route.activeEntry);
    }
    // The console stays clean: no error, no uncaught exception.
    expect(consoleErrors(), `the ${route.path} route must not log errors`).toEqual([]);
    // The cold load stays inside the declared budget.
    expect(loadMs, `the ${route.path} route must load within ${LOAD_BUDGET_MS} ms`).toBeLessThan(LOAD_BUDGET_MS);
  });
}

test("the landing page carries the four doors and its real h1", async ({ page }) => {
  await page.goto("/", { waitUntil: "load" });
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Layered Data");
  for (const door of ["/hierarchy", "/formalisms", "/views", "/install"]) {
    await expect(page.locator(`a[href="${door}"]`).first()).toBeVisible();
  }
});

test("an unknown route answers the 404 page inside the shell", async ({ page }) => {
  const consoleErrors = collectConsoleErrors(page);
  await page.goto("/nowhere", { waitUntil: "load" });
  await expect(page.getByTestId("not-found-page")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("404");
  // The shell still renders: the nav and the footer stay.
  await expect(page.getByTestId("page-shell-footer")).toBeVisible();
  expect(consoleErrors()).toEqual([]);
});

test("the views page draws the corpus's own views, their verdicts stated (issue 51)", async ({ page }) => {
  const consoleErrors = collectConsoleErrors(page);
  await page.goto("/views", { waitUntil: "load" });
  await expect(page.getByTestId("views-page")).toBeVisible();
  // The corpus's seven views, measured: six drawn (the half-adder
  // through the circuit lens, the dinner through the Kahn lens, the
  // dinner through the Petri lens, the diamond through the generic
  // lens, and the two views of the proof corpus - the bound course
  // and the deliberately faulty proof-sins), the family viewpoint
  // stating its unbound state instead.
  await expect(page.getByTestId("views-drawing")).toHaveCount(6);
  // Two verdict blocks: the unbound family viewpoint, and the proof
  // sins view - the committed witness that an invalid drawing
  // produces explicit verdicts, never a raw error in the UI.
  await expect(page.getByTestId("views-verdicts")).toHaveCount(2);
  // Two verdict blocks, each pinned by its own text (a bare locator
  // would trip the strict mode on the two-element resolution).
  await expect(page.getByTestId("views-verdicts").filter({ hasText: "binds no model" })).toHaveCount(1);
  await expect(page.getByTestId("views-verdicts").filter({ hasText: "blob" })).toHaveCount(1);
  // The drawn counts are measured, never hardcoded: the largest view
  // (the dinner, 25 nodes) is present with its svg drawing.
  await expect(page.locator('[data-testid="views-drawing"][data-view="kahn-course"]')).toBeVisible();
  await expect(page.locator('[data-testid="views-drawing"][data-view="proof-course"]')).toBeVisible();
  expect(consoleErrors()).toEqual([]);
});
