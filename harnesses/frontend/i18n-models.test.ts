import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  DEFAULT_LOCALE,
  FALLBACK_LOCALE,
  LOCALES,
  TRANSLATION_NAMESPACE,
  isLocale,
  localeResourcePath,
} from "../../src/models/i18n.ts";
import {
  KERNEL_MESSAGE_CODES,
  createKernelMessage,
  isKernelMessageCode,
  kernelMessageKey,
} from "../../src/models/messages.ts";

// Anchor tests of the i18n domain model and the kernel message
// mechanism: each assertion fails if the guarded behavior regresses.
// The last block ties the mechanism to the locale files: every kernel
// message code must resolve to a key present in both locales.

/** Reads one locale resource file as a nested record. */
function readLocale(locale: string): Record<string, unknown> {
  const path = `src/public/locales/${locale}/${TRANSLATION_NAMESPACE}.json`;
  return JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
}

/** Resolves a dotted key against a nested record; undefined when absent. */
function resolveKey(record: Record<string, unknown>, key: string): unknown {
  let current: unknown = record;
  for (const segment of key.split(".")) {
    if (typeof current !== "object" || current === null) return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

void describe("i18n locale model", () => {
  void it("pins the default and fallback locale as English, French supported", () => {
    assert.equal(DEFAULT_LOCALE, "en");
    assert.equal(FALLBACK_LOCALE, "en");
    assert.deepEqual([...LOCALES].sort(), ["en", "fr"]);
  });

  void it("narrows locales with a type guard and rejects junk", () => {
    assert.equal(isLocale("en"), true);
    assert.equal(isLocale("fr"), true);
    assert.equal(isLocale("de"), false);
    assert.equal(isLocale(""), false);
    assert.equal(isLocale(undefined), false);
    assert.equal(isLocale(42), false);
  });

  void it("builds the resource path of a locale namespace", () => {
    assert.equal(
      localeResourcePath({ locale: "fr", namespace: TRANSLATION_NAMESPACE }),
      "/locales/fr/translation.json",
    );
    assert.equal(
      localeResourcePath({ locale: DEFAULT_LOCALE, namespace: TRANSLATION_NAMESPACE }),
      "/locales/en/translation.json",
    );
  });
});

void describe("kernel message mechanism", () => {
  void it("keeps codes English kebab-case and rejects unknown codes", () => {
    for (const code of KERNEL_MESSAGE_CODES) {
      assert.match(code, /^[a-z]+(-[a-z]+)*$/);
      assert.equal(isKernelMessageCode(code), true);
    }
    assert.equal(isKernelMessageCode("fournit"), false);
    assert.equal(isKernelMessageCode("attendu-trahi"), false);
    assert.equal(isKernelMessageCode(""), false);
    assert.equal(isKernelMessageCode(null), false);
  });

  void it("builds messages with named params, never a pre-rendered string", () => {
    assert.deepEqual(createKernelMessage({ code: "provides" }), { code: "provides", params: {} });
    assert.deepEqual(createKernelMessage({ code: "provides", params: { layer: "base", key: "node" } }), {
      code: "provides",
      params: { layer: "base", key: "node" },
    });
  });

  void it("property: every code maps to a distinct namespaced key", () => {
    const keys = KERNEL_MESSAGE_CODES.map((code) => kernelMessageKey(code));
    assert.equal(new Set(keys).size, KERNEL_MESSAGE_CODES.length);
    for (const key of keys) {
      assert.match(key, /^messages\.[a-z]+(-[a-z]+)*$/);
    }
  });

  void it("property: every kernel message code has a string in both locales", () => {
    const english = readLocale("en");
    const french = readLocale("fr");
    for (const code of KERNEL_MESSAGE_CODES) {
      const key = kernelMessageKey(code);
      assert.equal(typeof resolveKey(english, key), "string", `en missing ${key}`);
      assert.equal(typeof resolveKey(french, key), "string", `fr missing ${key}`);
    }
  });
});
