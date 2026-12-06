import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it } from "node:test";
import { createServer } from "vite";
import type { ViteDevServer } from "vite";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { initI18n } from "../../src/infrastructure/i18n.ts";
import type { ResourceLoader } from "../../src/infrastructure/i18n.ts";
import type { ThemeController } from "../../src/services/theme.ts";
import type { ReactElement } from "react";

// Anchor tests of the shell pages and chrome (issue 09): the landing
// page carries a real h1, NotFound renders inside the common shell
// shape, the loading state is announced, and the theme picker's copy is
// localized. Components load through Vite SSR (Node cannot run .tsx).

/** In-memory ResourceLoader serving the real locale files from disk. */
function createDiskResourceLoader(): ResourceLoader {
  return {
    loadResource(options) {
      const path = `src/public${options.path}`;
      return Promise.resolve(JSON.parse(readFileSync(path, "utf8")) as unknown);
    },
  };
}

/** A theme controller stub resolving to light. */
const STUB_THEME: ThemeController = {
  getChoice: () => "system",
  getResolved: () => "light",
  setChoice: () => {},
  subscribe: () => () => {},
};

type ComponentModule = Record<string, (props: Record<string, never>) => ReactElement>;

async function loadComponent(server: ViteDevServer, path: string, name: string): Promise<(props: Record<string, never>) => ReactElement> {
  const module = (await server.ssrLoadModule(resolve(path))) as ComponentModule;
  return module[name] as (props: Record<string, never>) => ReactElement;
}

void describe("shell pages and chrome", () => {
  void it("renders the landing page with a real h1, the 404 page, and the loading state", async () => {
    const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
    try {
      const landing = await loadComponent(server, "src/presentation/pages/LandingPage.tsx", "LandingPage");
      const notFound = await loadComponent(server, "src/presentation/pages/NotFoundPage.tsx", "NotFoundPage");
      const loading = await loadComponent(server, "src/presentation/LoadingState.tsx", "LoadingState");
      const landingMarkup = renderToStaticMarkup(createElement(landing, {}));
      assert.match(landingMarkup, /<h1>Layered Data<\/h1>/);
      const notFoundMarkup = renderToStaticMarkup(createElement(notFound, {}));
      assert.ok(notFoundMarkup.includes('data-testid="not-found-page"'));
      assert.match(notFoundMarkup, /<h1>404<\/h1>/);
      const loadingMarkup = renderToStaticMarkup(createElement(loading, {}));
      assert.ok(loadingMarkup.includes('role="status"'));
      assert.ok(loadingMarkup.includes('data-testid="loading-state"'));
    } finally {
      await server.close();
    }
  });

  void it("renders the theme picker with localized labels in English and French", async () => {
    const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
    try {
      const instance = await initI18n({ loader: createDiskResourceLoader() });
      const picker = (await server.ssrLoadModule(resolve("src/presentation/ThemePicker.tsx"))) as unknown as {
        ThemePicker: (props: { readonly theme: ThemeController }) => ReactElement;
      };
      const english = renderToStaticMarkup(createElement(picker.ThemePicker, { theme: STUB_THEME }));
      assert.ok(english.includes('aria-label="Theme"'), `expected the English group label, got: ${english}`);
      assert.ok(english.includes(">Light<") && english.includes(">Dark<") && english.includes(">System<"));
      await instance.changeLanguage("fr");
      const french = renderToStaticMarkup(createElement(picker.ThemePicker, { theme: STUB_THEME }));
      assert.ok(french.includes('aria-label="Thème"'), `expected the French group label, got: ${french}`);
      assert.ok(french.includes(">Clair<") && french.includes(">Sombre<") && french.includes(">Système<"));
      await instance.changeLanguage("en");
    } finally {
      await server.close();
    }
  });
});
