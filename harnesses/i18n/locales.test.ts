import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { LOCALES, TRANSLATION_NAMESPACE } from "../../src/models/i18n.ts";
import {
  checkLocaleCompleteness,
  declaredMessageKeys,
  extractTranslationKeys,
  flattenLocale,
  interpolationParams,
} from "./locales.ts";

// Anchor tests of the i18n gate: every rejection path of the
// completeness check must produce its violation, and the live property
// asserts the gate is green on the real tree (tracked src/ sources
// against the real locale files).

void describe("extractTranslationKeys", () => {
  void it("extracts literal keys with optional inline defaults, once each", () => {
    const source = [
      'const a = t("app.health.ok");',
      'const b = t("app.health.error", "Service unavailable");',
      'const c = t("app.health.ok");',
      'const d = t(keyVariable);',
      'const e = format("app.health.ok");',
    ].join("\n");
    assert.deepEqual(extractTranslationKeys(source), [
      { key: "app.health.ok", defaultValue: undefined },
      { key: "app.health.error", defaultValue: "Service unavailable" },
    ]);
  });
});

void describe("flattenLocale and interpolationParams", () => {
  void it("flattens nested resources to dotted keys and reads {{params}}", () => {
    const flattened = flattenLocale({ app: { health: { ok: "Available" } }, messages: { provides: "{{layer}}" } });
    assert.deepEqual(
      [...flattened.entries()].sort(([a], [b]) => a.localeCompare(b)),
      [
        ["app.health.ok", "Available"],
        ["messages.provides", "{{layer}}"],
      ],
    );
    assert.deepEqual(interpolationParams("expected {{expected}}, got {{ actual }}"), ["actual", "expected"]);
  });
});

void describe("checkLocaleCompleteness", () => {
  const cleanLocales = {
    en: { app: { title: "Layered Data" } },
    fr: { app: { title: "Layered Data" } },
  };

  void it("accepts complete matching locales", () => {
    assert.deepEqual(checkLocaleCompleteness({ extractedKeys: ["app.title"], locales: cleanLocales }), []);
  });

  void it("flags a key missing in one locale", () => {
    const violations = checkLocaleCompleteness({
      extractedKeys: ["app.title"],
      locales: { en: cleanLocales.en, fr: { app: {} } },
    });
    assert.deepEqual(violations, ['missing key "app.title" in locale "fr"']);
  });

  void it("flags an empty value, an orphan key and a param mismatch", () => {
    const violations = checkLocaleCompleteness({
      extractedKeys: ["app.title", "messages.provides"],
      locales: {
        en: { app: { title: "", extra: "Orphan" }, messages: { provides: "Layer {{layer}} provides {{key}}." } },
        fr: { app: { title: "Layered Data" }, messages: { provides: "La couche {{layer}} fournit {{cle}}." } },
      },
    });
    assert.ok(violations.some((violation) => violation.startsWith('empty value for key "app.title" in locale "en"')));
    assert.ok(violations.some((violation) => violation.startsWith('orphan key "app.extra" in locale "en"')));
    assert.ok(
      violations.some((violation) => violation.startsWith('param mismatch for key "messages.provides"')),
      `expected a param mismatch, got: ${violations.join(" | ")}`,
    );
  });

  void it("property: the gate is green on the real tree", () => {
    const sources = execFileSync("git", ["ls-files", "--", "src"], { encoding: "utf8" })
      .split("\n")
      .filter((path) => path.endsWith(".ts") || path.endsWith(".tsx"));
    const extractedKeys = [
      ...new Set([
        ...sources.flatMap((path) => extractTranslationKeys(readFileSync(path, "utf8")).map((use) => use.key)),
        ...declaredMessageKeys(),
      ]),
    ];
    assert.ok(extractedKeys.length > 0, "expected at least one extracted key in src/");
    const locales: Record<string, Record<string, unknown>> = {};
    for (const locale of LOCALES) {
      const path = `src/public/locales/${locale}/${TRANSLATION_NAMESPACE}.json`;
      locales[locale] = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    }
    assert.deepEqual(checkLocaleCompleteness({ extractedKeys, locales }), []);
  });
});
