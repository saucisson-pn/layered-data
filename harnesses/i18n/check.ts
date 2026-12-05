import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { LOCALES, TRANSLATION_NAMESPACE } from "../../src/models/i18n.ts";
import { checkLocaleCompleteness, declaredMessageKeys, extractTranslationKeys } from "./locales.ts";

// The i18n completeness gate, part of the verification chain (npm test
// runs it after the harness suite): it extracts every t("...") key used
// under src/ and fails when a key is missing, empty, orphaned in a
// locale file, or when the interpolation params differ across locales.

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

// Run only as a script, so the harness test can import the pure module.
const invokedDirectly = process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1];
if (invokedDirectly) {
  const extractedKeys = [
    ...new Set([
      ...trackedSources().flatMap((path) => extractTranslationKeys(readFileSync(path, "utf8")).map((use) => use.key)),
      ...declaredMessageKeys(),
    ]),
  ];
  const locales: Record<string, Record<string, unknown>> = {};
  for (const locale of LOCALES) {
    locales[locale] = readLocaleResource(locale);
  }
  const violations = checkLocaleCompleteness({ extractedKeys, locales });
  if (violations.length > 0) {
    console.error("i18n-check: failures:");
    for (const violation of violations) {
      console.error(`  ${violation}`);
    }
    process.exit(1);
  }
  console.log(
    `i18n-check: ${extractedKeys.length} keys extracted from src/, complete in ${LOCALES.length} locales (${LOCALES.join(", ")})`,
  );
}
