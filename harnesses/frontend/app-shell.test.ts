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
import type { ReactElement } from "react";

/** Structural type of the App component, loaded through Vite SSR (Node cannot run .tsx). */
type AppComponent = (props: { readonly probe: HealthProbe }) => ReactElement;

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

/** Loads the real App component through Vite SSR and renders it statically. */
async function renderShell(server: ViteDevServer): Promise<string> {
  const module = (await server.ssrLoadModule(resolve("src/App.tsx"))) as { App: AppComponent };
  return renderToStaticMarkup(createElement(module.App, { probe: STUB_PROBE }));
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

      await instance.changeLanguage("fr");
      const frenchMarkup = await renderShell(server);
      assert.ok(frenchMarkup.includes("Chargement…"), `expected the French loading label, got: ${frenchMarkup}`);
      await instance.changeLanguage("en");
    } finally {
      await server.close();
    }
  });
});
