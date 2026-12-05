// Domain model of the i18n plumbing: the closed set of locales, the
// default and fallback locale, and the resource path scheme. The
// domain layer imports nothing from the application: no React, no
// Node, no services.

/** The closed set of UI locales. English is the default, French the second. */
export type Locale = "en" | "fr";

/** Every supported locale, single-sourced. */
export const LOCALES: readonly Locale[] = ["en", "fr"];

/** The default locale: English from day one. */
export const DEFAULT_LOCALE: Locale = "en";

/** The fallback locale: a missing key resolves to English. */
export const FALLBACK_LOCALE: Locale = "en";

/** The single translation namespace of the app. */
export const TRANSLATION_NAMESPACE = "translation";

/**
 * Type guard narrowing an unknown value to a Locale.
 */
export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (LOCALES as readonly string[]).includes(value);
}

/** Fields of localeResourcePath. */
export interface LocaleResourcePathOptions {
  readonly locale: Locale;
  readonly namespace: string;
}

/**
 * The URL path of one locale resource. The Vite public dir (src/public)
 * serves these at /locales/<locale>/<namespace>.json, in dev and from
 * the built dist.
 */
export function localeResourcePath(options: LocaleResourcePathOptions): string {
  return `/locales/${options.locale}/${options.namespace}.json`;
}
