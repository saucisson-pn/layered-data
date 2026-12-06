import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it } from "node:test";
import { createServer } from "vite";
import type { ViteDevServer } from "vite";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { RENDER_ERROR_CODE, boundaryStateFromError } from "../../src/models/errors.ts";
import type { LogCall } from "../../src/infrastructure/logging.ts";
import { initI18n } from "../../src/infrastructure/i18n.ts";
import type { ResourceLoader } from "../../src/infrastructure/i18n.ts";
import type { ReactElement } from "react";

// Anchor tests of the ErrorBoundary component (issue 09): the caught
// error is logged as the pinned structured event and the fallback
// replaces the tree with a localized reload label. Node cannot run
// .tsx, so both components load through Vite's SSR transform; the
// boundary class is driven directly because SSR does not fire
// componentDidCatch.

/** In-memory ResourceLoader serving the real locale files from disk. */
function createDiskResourceLoader(): ResourceLoader {
  return {
    loadResource(options) {
      const path = `src/public${options.path}`;
      return Promise.resolve(JSON.parse(readFileSync(path, "utf8")) as unknown);
    },
  };
}

interface BoundaryModule {
  readonly ErrorBoundary: new (props: { readonly children: unknown }) => {
    componentDidCatch(error: unknown): void;
  };
}

interface FallbackModule {
  readonly ErrorFallback: (props: { readonly code: string }) => ReactElement;
}

async function loadModules(server: ViteDevServer): Promise<{ boundary: BoundaryModule; fallback: FallbackModule }> {
  const boundary = (await server.ssrLoadModule(resolve("src/presentation/ErrorBoundary.tsx"))) as unknown as BoundaryModule;
  const fallback = (await server.ssrLoadModule(resolve("src/presentation/ErrorFallback.tsx"))) as unknown as FallbackModule;
  return { boundary, fallback };
}

void describe("ErrorBoundary component", () => {
  void it("pins the app.render.failed narration event and the derived state", async () => {
    const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
    try {
      const { boundary } = await loadModules(server);
      // The Vite-loaded boundary shares the module graph with a
      // Vite-loaded logging module, so the sink must be set on that
      // instance, not on the statically imported one.
      const logging = (await server.ssrLoadModule(resolve("src/infrastructure/logging.ts"))) as unknown as {
        setLogSink(sink: ((call: LogCall) => void) | undefined): void;
      };
      const events: LogCall[] = [];
      logging.setLogSink((call) => {
        events.push(call);
      });
      try {
        const instance = new boundary.ErrorBoundary({ children: null });
        instance.componentDidCatch(new Error("boom"));
        assert.deepEqual(boundaryStateFromError(new Error("boom")), { failed: true, code: RENDER_ERROR_CODE });
        const failed = events.filter((call) => call.event === "app.render.failed");
        assert.equal(failed.length, 1);
        assert.equal(failed[0]?.level, "ERROR");
        assert.deepEqual(failed[0]?.fields, { code: RENDER_ERROR_CODE, cause: "Error: boom" });
      } finally {
        logging.setLogSink(undefined);
      }
    } finally {
      await server.close();
    }
  });

  void it("renders the localized fallback with the stable code in a data attribute", async () => {
    const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
    try {
      const instance = await initI18n({ loader: createDiskResourceLoader() });
      assert.equal(instance.language, "en");
      const { fallback } = await loadModules(server);
      const markup = renderToStaticMarkup(createElement(fallback.ErrorFallback, { code: RENDER_ERROR_CODE }));
      assert.ok(markup.includes('data-error-code="render-error"'));
      assert.ok(markup.includes("Reload"), `expected the English reload label, got: ${markup}`);
      await instance.changeLanguage("fr");
      const french = renderToStaticMarkup(createElement(fallback.ErrorFallback, { code: RENDER_ERROR_CODE }));
      assert.ok(french.includes("Recharger"), `expected the French reload label, got: ${french}`);
      await instance.changeLanguage("en");
    } finally {
      await server.close();
    }
  });
});
