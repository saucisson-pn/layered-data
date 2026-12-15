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

void describe("the bundle measurement (item 43, re-ruled by the owner 2026-12-15)", () => {
  void it("pins the rule: no size cap, assets out of the bundle, lazy chunks pinned", () => {
    const check = readFileSync("harnesses/frontend/bundle-check.ts", "utf8");
    // The bundle carries no byte budget - the owner re-ruled it: the
    // program ships inside the bundle, assets stay outside it.
    assert.doesNotMatch(check, /BUNDLE_BUDGET/, "the bundle check must not carry a size cap");
    // The check still refuses a single-chunk build (a split that moved
    // nothing) and still measures the real dist output.
    assert.match(check, /chunks\.length < 2/);
    assert.match(check, /totalBytes/);
    // Assets stay out of the shipped JavaScript: the build inlines
    // nothing (assetsInlineLimit: 0) and the corpus loads as ?url.
    const viteConfig = readFileSync("vite.config.ts", "utf8");
    assert.match(viteConfig, /assetsInlineLimit:\s*0/, "no asset may be inlined into the JavaScript");
    const corpus = readFileSync("src/infrastructure/corpus.ts", "utf8");
    assert.match(corpus, /\?url/, "the corpus sources must load as static assets, never as inlined script");
  });
});

void describe("the bounded lists of the shipped stylesheet (item 43)", () => {
  /** The shipped stylesheet, read as it ships. */
  const CSS = readFileSync("src/index.css", "utf8");

  /** The flat data panel source, read as it ships. */
  const FLAT = readFileSync("src/presentation/workshop/FlatDataPanel.tsx", "utf8");

  /** One CSS rule block: its selector and its declarations. */
  interface CssRule {
    readonly selector: string;
    readonly declarations: string;
  }

  /** Extracts every single-selector rule block of the stylesheet. */
  function rulesOf(css: string): CssRule[] {
    const rules: CssRule[] = [];
    for (const match of css.matchAll(/\.([A-Za-z_-]+)\s*\{([^}]*)\}/g)) {
      const selector = match[1];
      const declarations = match[2] ?? "";
      if (selector !== undefined) {
        rules.push({ selector, declarations });
      }
    }
    return rules;
  }

  /** The list containers the UI renders: each must declare its bound and scroll inside it. */
  const LIST_CONTAINERS = [
    "formalisms__list",
    "workshop-layers",
    "workshop-panel__source",
    "workshop-panel__scroll",
    "source-view",
    "editor__palette",
  ];

  void it("bounds every list container - no list grows the page", () => {
    const rules = rulesOf(CSS);
    for (const container of LIST_CONTAINERS) {
      const rule = rules.find((candidate) => candidate.selector === container);
      assert.ok(rule !== undefined, `.${container} must have a rule in the shipped stylesheet`);
      assert.match(rule.declarations, /max-height\s*:/, `.${container} must declare a bound`);
      assert.match(rule.declarations, /overflow-y\s*:\s*(auto|scroll)/, `.${container} must scroll inside its bound`);
    }
  });

  void it("wraps the flat key table in the bounded scroll region", () => {
    // The table itself carries no bound - the wrapper owns it, so the
    // sticky header stays readable while the region scrolls.
    assert.match(FLAT, /className="workshop-panel__scroll">[\s\S]*?<table className="workshop-keys"/, "the key table must render inside the bounded scroll region");
    assert.match(CSS, /\.workshop-panel__scroll \.workshop-keys th\s*\{[\s\S]*?position:\s*sticky/, "the header must stay sticky inside the scroll region");
  });
});
