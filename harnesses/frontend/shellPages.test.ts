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
import type { ToastService } from "../../src/services/toast.ts";
import type { ToastCode } from "../../src/models/toast.ts";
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

interface LoadComponentOptions {
  readonly server: ViteDevServer;
  readonly path: string;
  readonly name: string;
}

async function loadComponent(options: LoadComponentOptions): Promise<(props: Record<string, never>) => ReactElement> {
  const module = (await options.server.ssrLoadModule(resolve(options.path))) as ComponentModule;
  return module[options.name] as (props: Record<string, never>) => ReactElement;
}

void describe("shell pages and chrome", () => {
  void it("renders the landing page with a real h1, the 404 page, and the loading state", async () => {
    const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
    try {
      const landing = await loadComponent({ server, path: "src/presentation/pages/LandingPage.tsx", name: "LandingPage" });
      const notFound = await loadComponent({ server, path: "src/presentation/pages/NotFoundPage.tsx", name: "NotFoundPage" });
      const loading = await loadComponent({ server, path: "src/presentation/LoadingState.tsx", name: "LoadingState" });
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

void describe("logo family", () => {
  void it("picks the palette variant from the resolved theme", async () => {
    const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
    try {
      const logo = (await server.ssrLoadModule(resolve("src/presentation/Logo.tsx"))) as unknown as {
        Logo: (props: { readonly resolved: string }) => ReactElement;
      };
      const light = renderToStaticMarkup(createElement(logo.Logo, { resolved: "light" }));
      assert.ok(light.includes('fill="#15803d"'), `expected the light accent, got: ${light}`);
      assert.ok(light.includes('stroke="#0f172a"'), `expected the light base, got: ${light}`);
      assert.ok(light.includes('aria-label="Layered Data"'));
      const dark = renderToStaticMarkup(createElement(logo.Logo, { resolved: "dark" }));
      assert.ok(dark.includes('fill="#4ade80"'), `expected the dark accent, got: ${dark}`);
      assert.ok(dark.includes('stroke="#f1f5f9"'), `expected the dark base, got: ${dark}`);
    } finally {
      await server.close();
    }
  });
});

void describe("toast region", () => {
  void it("renders a pushed probe-failure toast with its localized message and dismiss label", async () => {
    const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
    try {
      const instance = await initI18n({ loader: createDiskResourceLoader() });
      const toastModule = (await server.ssrLoadModule(resolve("src/presentation/toast.tsx"))) as unknown as {
        ToastProvider: (props: { readonly service: ToastService; readonly children: ReactElement }) => ReactElement;
      };
      const serviceModule = (await server.ssrLoadModule(resolve("src/services/toast.ts"))) as unknown as {
        createToastService(): ToastService;
      };
      const toastModel = (await server.ssrLoadModule(resolve("src/models/toast.ts"))) as unknown as {
        toastCode(this: void, value: string): ToastCode;
      };
      const brand = toastModel.toastCode;
      const service = serviceModule.createToastService();
      service.push({ variant: "error", code: brand("probe-failed") });
      const markup = renderToStaticMarkup(
        createElement(toastModule.ToastProvider, { service, children: createElement("div", {}) }),
      );
      assert.ok(markup.includes('data-toast-code="probe-failed"'));
      assert.ok(markup.includes("The health probe failed"), `expected the English message, got: ${markup}`);
      assert.ok(markup.includes("Dismiss"), `expected the English dismiss label, got: ${markup}`);
      await instance.changeLanguage("fr");
      const french = renderToStaticMarkup(
        createElement(toastModule.ToastProvider, { service, children: createElement("div", {}) }),
      );
      assert.ok(french.includes("Échec de la sonde de santé"), `expected the French message, got: ${french}`);
      assert.ok(french.includes("Fermer"), `expected the French dismiss label, got: ${french}`);
      await instance.changeLanguage("en");
    } finally {
      await server.close();
    }
  });
});
