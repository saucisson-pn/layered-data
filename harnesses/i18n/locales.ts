// Pure logic of the i18n extraction and completeness gate: which
// translation keys a source file uses, and whether the locale files
// cover exactly those keys, in every locale, with matching interpolation
// params. The scripts (check.ts, extract.ts) do the I/O; the harness
// test pins this module.

import { KERNEL_MESSAGE_CODES, kernelMessageKey } from "../../src/models/messages.ts";

/** One extracted use of the translation function. */
export interface ExtractedKey {
  readonly key: string;
  readonly defaultValue: string | undefined;
}

// Matches t("key") and t("key", "default") / t("key", {...}) calls with
// a string-literal first argument, so computed keys are not extracted.
const TRANSLATION_CALL_PATTERN = /\bt\(\s*"((?:[^"\\]|\\.)*)"(?:\s*,\s*"((?:[^"\\]|\\.)*)")?/g;
const INTERPOLATION_PATTERN = /\{\{\s*([^}\s]+)\s*\}\}/g;

/**
 * Extracts the translation keys used in one source text, with their
 * inline default value when present. Duplicated keys are returned once.
 */
export function extractTranslationKeys(source: string): ExtractedKey[] {
  const seen = new Map<string, string | undefined>();
  for (const match of source.matchAll(TRANSLATION_CALL_PATTERN)) {
    const key = match[1];
    const defaultValue = match[2];
    if (key !== undefined && !seen.has(key)) {
      seen.set(key, defaultValue);
    }
  }
  return [...seen.entries()].map(([key, defaultValue]) => ({ key, defaultValue }));
}

/**
 * The translation keys declared by the kernel message mechanism: codes
 * are rendered through renderKernelMessage, not through literal t()
 * calls, so the gate sources them from the closed code set.
 */
export function declaredMessageKeys(): string[] {
  return KERNEL_MESSAGE_CODES.map((code) => kernelMessageKey(code));
}

/** Fields of flattenLocale: the optional key prefix for the recursion. */
export interface FlattenLocaleOptions {
  readonly prefix?: string;
}

/** Flattens a nested locale resource into dotted keys mapped to their string values. */
export function flattenLocale(
  resource: Record<string, unknown>,
  options: FlattenLocaleOptions = {},
): Map<string, string> {
  const { prefix = "" } = options;
  const flattened = new Map<string, string>();
  for (const [segment, value] of Object.entries(resource)) {
    const key = prefix === "" ? segment : `${prefix}.${segment}`;
    if (typeof value === "string") {
      flattened.set(key, value);
    } else if (typeof value === "object" && value !== null) {
      for (const [childKey, childValue] of flattenLocale(value as Record<string, unknown>, { prefix: key })) {
        flattened.set(childKey, childValue);
      }
    }
  }
  return flattened;
}

/** The interpolation parameter names of one localized string. */
export function interpolationParams(value: string): string[] {
  return [...value.matchAll(INTERPOLATION_PATTERN)].map((match) => match[1] ?? "").sort();
}

/** Fields of checkLocaleCompleteness. */
export interface CheckLocaleCompletenessOptions {
  readonly extractedKeys: readonly string[];
  readonly locales: Readonly<Record<string, Record<string, unknown>>>;
}

/** Fields of the flattened-locale view shared by the gate helpers. */
interface FlattenedLocales {
  readonly flattenedLocales: ReadonlyMap<string, Map<string, string>>;
}

/** Missing or empty keys: every extracted key must exist non-empty in every locale. */
function missingOrEmptyKeyViolations(options: FlattenedLocales & { readonly extractedKeys: readonly string[] }): string[] {
  const { extractedKeys, flattenedLocales } = options;
  const violations: string[] = [];
  for (const key of extractedKeys) {
    for (const [locale, flattened] of flattenedLocales) {
      const value = flattened.get(key);
      if (value === undefined) {
        violations.push(`missing key "${key}" in locale "${locale}"`);
      } else if (value === "") {
        violations.push(`empty value for key "${key}" in locale "${locale}"`);
      }
    }
  }
  return violations;
}

/** Orphan keys: no locale may carry a key that src/ never uses. */
function orphanKeyViolations(options: FlattenedLocales & { readonly extracted: ReadonlySet<string> }): string[] {
  const { flattenedLocales, extracted } = options;
  const violations: string[] = [];
  for (const [locale, flattened] of flattenedLocales) {
    for (const key of flattened.keys()) {
      if (!extracted.has(key)) {
        violations.push(`orphan key "${key}" in locale "${locale}" (not used in src/)`);
      }
    }
  }
  return violations;
}

/** Param mismatches: the interpolation params of a key must match across locales. */
function paramMismatchViolations(options: FlattenedLocales & { readonly extractedKeys: readonly string[] }): string[] {
  const { extractedKeys, flattenedLocales } = options;
  const violations: string[] = [];
  for (const key of extractedKeys) {
    const paramSets = new Map<string, string[]>();
    for (const [locale, flattened] of flattenedLocales) {
      const value = flattened.get(key);
      if (value !== undefined) paramSets.set(locale, interpolationParams(value));
    }
    const reference = [...paramSets.entries()][0];
    if (reference === undefined) continue;
    for (const [locale, params] of paramSets) {
      if (locale !== reference[0] && params.join(" ") !== reference[1].join(" ")) {
        violations.push(
          `param mismatch for key "${key}": locale "${reference[0]}" has [${reference[1].join(", ")}], locale "${locale}" has [${params.join(", ")}]`,
        );
      }
    }
  }
  return violations;
}

/**
 * The completeness gate: every extracted key exists with a non-empty
 * value in every locale, no locale carries an orphan key, and the
 * interpolation params of a key match across locales. Returns the list
 * of violations; empty means green.
 */
export function checkLocaleCompleteness(options: CheckLocaleCompletenessOptions): string[] {
  const { extractedKeys, locales } = options;
  const flattenedLocales = new Map<string, Map<string, string>>();
  for (const [locale, resource] of Object.entries(locales)) {
    flattenedLocales.set(locale, flattenLocale(resource));
  }
  const extracted = new Set(extractedKeys);
  return [
    ...missingOrEmptyKeyViolations({ extractedKeys, flattenedLocales }),
    ...orphanKeyViolations({ flattenedLocales, extracted }),
    ...paramMismatchViolations({ extractedKeys, flattenedLocales }),
  ];
}
