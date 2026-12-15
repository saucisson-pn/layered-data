import { test, expect, type Page } from "@playwright/test";

// The editor suite (item 44): one flowing story against the real
// server - the session is server-side, so the story is serial and
// the reload proves the resumption. The whole flow runs under the
// development identity (AUTH_DISABLED=1): the editor is drivable,
// and the anonymous 401-login flow of original #198 cannot be
// produced under that flag - it stays pinned by the unit suites
// (the client's bounded, visible state) and is this suite's stated
// limit. Every step's announcement is asserted in the live region:
// the accessibility contract and the functional contract are the
// same assertions here.

/** The serial story's time budget: the per-test override of the config's 30 s default. */
const EDITOR_STORY_TIMEOUT_MS = 60_000;

test.describe.configure({ mode: "serial" });

/** The palette button of one declared glyph. */
function paletteButton(page: Page, type: string) {
  return page.locator(".editor__palette").getByRole("button", { name: type });
}

/** The placed elements of one glyph type on the canvas. */
function placedElements(page: Page, type: string) {
  return page.locator(`[data-testid="editor-canvas"] g[aria-label="${type}"]`);
}

test("the editor: create a model, draw with the pointer and the keyboard, resume after a reload", async ({ page }) => {
  test.setTimeout(EDITOR_STORY_TIMEOUT_MS);

  // 1. The new-model form (the dev identity is authenticated, no session to resume).
  await page.goto("/editor", { waitUntil: "load" });
  await expect(page.getByTestId("editor-page")).toBeVisible();
  const name = page.locator("#editor-model-name");
  await expect(name).toBeVisible();
  await name.fill("end-to-end-model");
  await page.locator("#editor-model-formalism").selectOption("petrinet-scheme");
  await page.locator("#editor-model-display").selectOption("petrinet-display");
  await page.getByRole("button", { name: "Create the model" }).click();

  // 2. The canvas and the three declared glyphs of the real display.
  await expect(page.getByTestId("editor-canvas")).toBeVisible();
  await expect(paletteButton(page, "place_type")).toBeVisible();
  await expect(paletteButton(page, "transition_type")).toBeVisible();
  await expect(paletteButton(page, "arc_type")).toBeVisible();

  // 3. Place two glyphs from the palette - the pointer path.
  await paletteButton(page, "place_type").click();
  await expect(page.getByTestId("editor-live-region")).toContainText("One place_type placed.");
  await paletteButton(page, "transition_type").click();
  const places = placedElements(page, "place_type");
  const transitions = placedElements(page, "transition_type");
  await expect(places).toHaveCount(1);
  await expect(transitions).toHaveCount(1);

  // 4. Wire the connector in two clicks - the pointer path.
  await paletteButton(page, "arc_type").click();
  await expect(page.getByTestId("editor-live-region")).toContainText("Click the source of the arc_type.");
  await places.first().click();
  await expect(page.getByTestId("editor-live-region")).toContainText("Click the target of the arc_type.");
  await transitions.first().click();
  await expect(page.getByTestId("editor-live-region")).toContainText("A arc_type arc is drawn.");
  await expect(page.locator('[data-testid="editor-canvas"] polyline')).toHaveCount(1);

  // 5. Select the arc from the keyboard and drop an inflection point by a canvas click.
  const arcHitbox = page.locator('[data-testid="editor-canvas"] line[role="button"]');
  await arcHitbox.click();
  await expect(page.getByTestId("editor-live-region")).toContainText("Arc a1 selected");
  await page.getByTestId("editor-canvas").click({ position: { x: 60, y: 350 } });
  await expect(page.getByTestId("editor-live-region")).toContainText("Inflection point added to the selected arc.");

  // 6. The keyboard path: Enter places from the focused palette button,
  //    the arrow keys move the focused element, Escape cancels.
  await paletteButton(page, "place_type").focus();
  await page.keyboard.press("Enter");
  await expect(places).toHaveCount(2);
  const third = places.nth(1);
  await third.click();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("editor-live-region")).toContainText("moved by the arrow key");
  // The element's keydown bubbles to the canvas: Escape cancels there.
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("editor-live-region")).toContainText("The connector tool and the selection are cancelled.");

  // 7. The autosave commits (800 ms debounce), the live region says the version.
  await expect(page.getByTestId("editor-live-region")).toContainText("Saved (version", { timeout: 5_000 });

  // 8. The reload resumes the server-side session: the same canvas.
  await page.reload({ waitUntil: "load" });
  await expect(page.getByTestId("editor-canvas")).toBeVisible();
  await expect(placedElements(page, "place_type")).toHaveCount(2);
  await expect(placedElements(page, "transition_type")).toHaveCount(1);
  await expect(page.locator('[data-testid="editor-canvas"] polyline')).toHaveCount(1);
});
