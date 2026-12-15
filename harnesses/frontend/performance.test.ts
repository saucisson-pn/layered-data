import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

// Anchor tests of the code splitting (item 43): every route page
// beyond the landing and the 404 must be its own lazy chunk behind
// the honest loading state - the first paint and the emergency page
// never wait on a chunk fetch.

/** The app shell source, read as it ships. */
const APP = readFileSync("src/App.tsx", "utf8");

void describe("the code splitting of the route pages (item 43)", () => {
  /** The heavy route pages: each must be its own lazy chunk. */
  const LAZY_PAGES = [
    "HierarchyPage",
    "FormalismsPage",
    "FiliationPage",
    "TutorialPage",
    "ViewsPage",
    "InstallPage",
    "WorkshopPage",
    "EditorPage",
    "ReviewPage",
  ];

  void it("lazy-loads every route page beyond the landing and the 404", () => {
    for (const page of LAZY_PAGES) {
      assert.match(APP, new RegExp(`const ${page} = lazy\\(async \\(\\) => \\(\\{ default: \\(await import\\("./presentation/pages/${page}\\.tsx"\\)\\)\\.${page} \\}\\)`), `${page} must load as its own lazy chunk`);
    }
    // The landing and the 404 stay in the entry: the first paint and
    // the emergency page never wait on a chunk fetch.
    assert.match(APP, /import \{ LandingPage \} from "\.\/presentation\/pages\/LandingPage\.tsx";/);
    assert.match(APP, /import \{ NotFoundPage \} from "\.\/presentation\/pages\/NotFoundPage\.tsx";/);
    // No page is still imported statically.
    for (const page of LAZY_PAGES) {
      assert.doesNotMatch(APP, new RegExp(`import \\{ ${page} \\} from`), `${page} must not be imported statically`);
    }
  });

  void it("renders the honest loading state while a chunk arrives", () => {
    assert.match(APP, /<Suspense fallback=\{<LoadingState \/>\}>/, "the suspense fallback must be the loading state");
  });
});
