import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { initI18n } from "../../src/infrastructure/i18n.ts";
import type { ResourceLoader } from "../../src/infrastructure/i18n.ts";
import { logEvent, setLogSink } from "../../src/infrastructure/logging.ts";
import type { LogCall } from "../../src/infrastructure/logging.ts";
import { renderKernelMessage } from "../../src/presentation/i18n.ts";
import { createKernelMessage } from "../../src/models/messages.ts";

// Execution harness of the i18n runtime: it boots the real i18next
// wiring (initI18n) over an in-memory ResourceLoader serving the actual
// locale files, and asserts the default locale, the French locale, the
// English fallback, the named-param rendering of kernel messages in
// both locales, and the pinned i18n.init narration event.

/** Builds an in-memory ResourceLoader over locale resources on disk. */
function createDiskResourceLoader(): ResourceLoader {
  return {
    loadResource(options) {
      const path = `src/public${options.path}`;
      return Promise.resolve(JSON.parse(readFileSync(path, "utf8")) as unknown);
    },
  };
}

/** Builds an in-memory ResourceLoader over given resources keyed by path. */
function createMemoryResourceLoader(resources: Record<string, unknown>): ResourceLoader {
  return {
    loadResource(options) {
      const resource = resources[options.path];
      if (resource === undefined) {
        return Promise.reject(new Error(`no resource for ${options.path}`));
      }
      return Promise.resolve(resource);
    },
  };
}

/** Reads one locale resource file as a nested record. */
function readLocale(locale: string): Record<string, unknown> {
  return JSON.parse(readFileSync(`src/public/locales/${locale}/translation.json`, "utf8")) as Record<string, unknown>;
}

void describe("i18n runtime", () => {
  void it("initializes with English as default locale over the real resources", async () => {
    const instance = await initI18n({ loader: createDiskResourceLoader() });
    assert.equal(instance.language, "en");
    assert.equal(instance.t("app.title"), "Layered Data");
    assert.equal(instance.t("app.health.ok"), "Service available");
    assert.equal(instance.t("app.health.loading"), "Loading…");
  });

  void it("switches to French and resolves the same keys in French", async () => {
    const instance = await initI18n({ loader: createDiskResourceLoader() });
    await instance.changeLanguage("fr");
    assert.equal(instance.t("app.health.ok"), "Service disponible");
    assert.equal(instance.t("app.health.error"), "Service indisponible");
  });

  void it("falls back to English for a key missing in French", async () => {
    const french = readLocale("fr");
    const health = (french.app as Record<string, unknown>).health as Record<string, unknown>;
    delete health.ok;
    const loader = createMemoryResourceLoader({
      "/locales/en/translation.json": readLocale("en"),
      "/locales/fr/translation.json": french,
    });
    const instance = await initI18n({ loader });
    await instance.changeLanguage("fr");
    assert.equal(instance.t("app.health.ok"), "Service available");
  });

  void it("renders kernel messages with named params in both locales", async () => {
    const instance = await initI18n({ loader: createDiskResourceLoader() });
    const message = createKernelMessage({
      code: "expectation-violated",
      params: { expected: "1", actual: "2" },
    });
    assert.equal(renderKernelMessage({ t: instance.t, message }), "Expectation violated: expected 1, got 2.");
    await instance.changeLanguage("fr");
    assert.equal(
      renderKernelMessage({ t: instance.t, message }),
      "Attente non satisfaite : attendu 1, obtenu 2.",
    );
  });

  void it("pins the i18n.init DEBUG narration event", async () => {
    const events: LogCall[] = [];
    setLogSink((call) => {
      events.push(call);
    });
    try {
      await initI18n({ loader: createDiskResourceLoader() });
    } finally {
      setLogSink(undefined);
    }
    const initEvents = events.filter((call) => call.event === "i18n.init");
    assert.equal(initEvents.length, 1);
    assert.deepEqual(initEvents[0], {
      level: "DEBUG",
      event: "i18n.init",
      fields: { locale: "en", fallback: "en", locales: ["en", "fr"], namespace: "translation" },
    });
    assert.equal(typeof logEvent, "function");
  });
});
