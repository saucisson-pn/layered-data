import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it } from "node:test";
import { createServer } from "vite";
import type { ViteDevServer } from "vite";
import { initI18n } from "../../src/infrastructure/i18n.ts";
import type { ResourceLoader } from "../../src/infrastructure/i18n.ts";
import type { HealthProbe } from "../../src/services/health.ts";
import type { AuthProbe } from "../../src/services/auth.ts";
import type { PullRequestsSource, VerdictsPort } from "../../src/services/reviewPanel.ts";
import type { SharedLayersSource } from "../../src/services/workshopLayers.ts";
import type { ModelEditorSessionPort } from "../../src/services/modelEditorSession.ts";
import type { ThemeController } from "../../src/services/theme.ts";
import type { ToastService } from "../../src/services/toast.ts";
import type { ReactElement } from "react";

/** Structural type of the App component, loaded through Vite SSR (Node cannot run .tsx). */
interface AppPropsShape {
  readonly probe: HealthProbe;
  readonly authProbe: AuthProbe;
  readonly reviewSource: PullRequestsSource;
  readonly reviewVerdicts: VerdictsPort;
  readonly layers: SharedLayersSource;
  readonly editorSession: ModelEditorSessionPort;
  readonly theme: ThemeController;
  readonly toasts: ToastService;
}

type AppComponent = (props: AppPropsShape) => ReactElement;

// Anchor test of the localized app shell (review finding: the shell
// renders its copy through t(), and nothing asserted it). Node cannot
// execute .tsx directly, so the real App component is loaded through
// Vite's SSR transform; the shell is rendered statically - effects do
// not run, so the health label is the localized "loading" string - in
// the default locale and in French.

/** In-memory ResourceLoader serving the real locale files from disk. */
function createDiskResourceLoader(): ResourceLoader {
  return {
    loadResource(options) {
      const path = `src/public${options.path}`;
      return Promise.resolve(JSON.parse(readFileSync(path, "utf8")) as unknown);
    },
  };
}

/** A probe that never resolves: the shell stays on the loading label in a static render. */
const STUB_PROBE: HealthProbe = { fetchHealthPayload: () => new Promise(() => {}) };

/** An auth probe that never resolves: the login panel stays on loading in a static render. */
const STUB_AUTH_PROBE: AuthProbe = { fetchMePayload: () => new Promise(() => {}) };

/** Review ports that never resolve: the review page stays on loading in a static render. */
const STUB_REVIEW_SOURCE: PullRequestsSource = { listOpen: () => new Promise(() => {}) };
const STUB_REVIEW_VERDICTS: VerdictsPort = {
  listVerdicts: () => new Promise(() => {}),
  recordVerdict: () => new Promise(() => {}),
};

/** A shared layers source that never resolves: the workshop page stays on loading in a static render. */
const STUB_LAYERS: SharedLayersSource = {
  listVisible: () => new Promise(() => {}),
  fetchSource: () => new Promise(() => {}),
};

/** A model-editor session port that never resolves: the editor page stays on loading in a static render. */
const STUB_EDITOR_SESSION: ModelEditorSessionPort = {
  resume: () => new Promise(() => {}),
  save: () => new Promise(() => {}),
  close: () => new Promise(() => {}),
};

/** A theme controller stub resolving to light; the static render never calls setChoice. */
const STUB_THEME: ThemeController = {
  getChoice: () => "system",
  getResolved: () => "light",
  setChoice: () => {},
  subscribe: () => () => {},
};

/** A toast service stub; the static render never pushes. */
const STUB_TOASTS: ToastService = {
  list: () => [],
  push: () => 1,
  dismiss: () => {},
  clear: () => {},
  subscribe: () => () => {},
};

/** Loads the real App component through Vite SSR and renders it statically. */
async function renderShell(server: ViteDevServer): Promise<string> {
  const module = (await server.ssrLoadModule(resolve("src/App.tsx"))) as { App: AppComponent };
  return renderToStaticMarkup(createElement(module.App, {
        probe: STUB_PROBE,
        authProbe: STUB_AUTH_PROBE,
        reviewSource: STUB_REVIEW_SOURCE,
        reviewVerdicts: STUB_REVIEW_VERDICTS,
        layers: STUB_LAYERS,
        editorSession: STUB_EDITOR_SESSION,
        theme: STUB_THEME,
        toasts: STUB_TOASTS,
      }));
}

void describe("app shell localization", () => {
  void it("renders the localized label in English by default and in French after a language change", async () => {
    const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
    try {
      const instance = await initI18n({ loader: createDiskResourceLoader() });
      assert.equal(instance.language, "en");
      const englishMarkup = await renderShell(server);
      assert.match(englishMarkup, /data-testid="app-health-label"/);
      assert.ok(englishMarkup.includes("Loading…"), `expected the English loading label, got: ${englishMarkup}`);
      // The footer carries the build version (issue 24), injected by
      // the vite.config.ts define from the package manifest.
      assert.match(englishMarkup, /data-testid="page-shell-footer"/);
      assert.ok(englishMarkup.includes("Layered Data v0.0.0"), `expected the version footer, got: ${englishMarkup}`);

      await instance.changeLanguage("fr");
      const frenchMarkup = await renderShell(server);
      assert.ok(frenchMarkup.includes("Chargement…"), `expected the French loading label, got: ${frenchMarkup}`);
      assert.match(frenchMarkup, /data-testid="page-shell-footer"/);
      await instance.changeLanguage("en");
    } finally {
      await server.close();
    }
  });
});
