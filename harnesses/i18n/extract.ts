import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { LOCALES, TRANSLATION_NAMESPACE } from "../../src/models/i18n.ts";
import { checkLocaleCompleteness, declaredMessageKeys, extractTranslationKeys } from "./locales.ts";

// String extraction (npm run i18n:extract): scans the tracked sources
// under src/ for t("key") / t("key", "default") calls and adds every
// missing key to each locale file. The English value is the inline
// default when present, else the key itself; the French value is seeded
// with the same text as a placeholder and listed as needing translation.
// The file is then re-checked by the completeness gate.

const SOURCE_ROOT = "src";
const LOCALE_ROOT = "src/public/locales";

/** The tracked TypeScript sources under src/, from git. */
function trackedSources(): string[] {
  return execFileSync("git", ["ls-files", "--", SOURCE_ROOT], { encoding: "utf8" })
    .split("\n")
    .filter((path) => path.endsWith(".ts") || path.endsWith(".tsx"));
}

/** Reads and parses one locale resource file. */
function readLocaleResource(locale: string): Record<string, unknown> {
  const path = `${LOCALE_ROOT}/${locale}/${TRANSLATION_NAMESPACE}.json`;
  return JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
}

/** Fields of the dotted-key helpers: the target record and the dotted key. */
interface DottedKeyTarget {
  readonly record: Record<string, unknown>;
  readonly key: string;
}

/** Sets a dotted key on a nested record, creating intermediate objects. */
function setDottedKey(options: DottedKeyTarget & { readonly value: string }): void {
  const { record, key, value } = options;
  const segments = key.split(".");
  let current = record;
  for (const segment of segments.slice(0, -1)) {
    const existing = current[segment];
    if (typeof existing !== "object" || existing === null) {
      current[segment] = {};
    }
    current = current[segment] as Record<string, unknown>;
  }
  current[segments[segments.length - 1] ?? key] = value;
}

/** Tells whether a dotted key already exists in a nested record. */
function hasDottedKey(options: DottedKeyTarget): boolean {
  const { record, key } = options;
  let current: unknown = record;
  for (const segment of key.split(".")) {
    if (typeof current !== "object" || current === null) return false;
    current = (current as Record<string, unknown>)[segment];
  }
  return current !== undefined;
}

// Run only as a script, so the harness test can import the pure module.
const invokedDirectly = process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1];
if (invokedDirectly) {
  const uses = [
    ...trackedSources().flatMap((path) => extractTranslationKeys(readFileSync(path, "utf8"))),
    ...declaredMessageKeys().map((key) => ({ key, defaultValue: undefined })),
  ];
  const resources: Record<string, Record<string, unknown>> = {};
  for (const locale of LOCALES) {
    resources[locale] = readLocaleResource(locale);
  }
  const added: string[] = [];
  const needingTranslation: string[] = [];
  for (const use of uses) {
    const seed = use.defaultValue ?? use.key;
    for (const locale of LOCALES) {
      const resource = resources[locale] as Record<string, unknown>;
      if (!hasDottedKey({ record: resource, key: use.key })) {
        setDottedKey({ record: resource, key: use.key, value: seed });
        added.push(use.key);
        if (locale !== "en") needingTranslation.push(use.key);
      }
    }
  }
  for (const locale of LOCALES) {
    const path = `${LOCALE_ROOT}/${locale}/${TRANSLATION_NAMESPACE}.json`;
    writeFileSync(path, `${JSON.stringify(resources[locale], null, 2)}\n`);
  }
  const violations = checkLocaleCompleteness({
    extractedKeys: uses.map((use) => use.key),
    locales: resources,
  });
  if (violations.length > 0) {
    console.error("i18n-extract: completeness gate still red after extraction:");
    for (const violation of violations) {
      console.error(`  ${violation}`);
    }
    process.exit(1);
  }
  console.log(`i18n-extract: ${added.length} keys added, ${uses.length} keys total, gate green`);
  for (const key of [...new Set(needingTranslation)]) {
    console.log(`  needs French translation: ${key}`);
  }
}
