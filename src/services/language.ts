import { DEFAULT_LOCALE, isLocale } from "../models/i18n.ts";
import type { Locale } from "../models/i18n.ts";

// Language orchestration (item 46, ADR-0110): the Preferences page's
// language choice, the same pattern as the theme controller - pure
// logic over two ports, the persisted preference and the i18n
// instance that renders the strings. The DOM and storage effects live
// in infrastructure, behind these interfaces; the choice applies to
// the whole shell at once, and the next visit starts where the
// visitor left it.

/** Port: the persisted language preference. */
export interface LanguagePreferenceStore {
  readLanguage(): unknown;
  writeLanguage(locale: Locale): void;
}

/** Port: the i18n instance that renders the strings. */
export interface I18nSink {
  /** Changes the active language; resolves when the resources are loaded. */
  changeLanguage(locale: Locale): Promise<unknown>;
}

/** The language controller handed to the presentation layer. */
export interface LanguageController {
  getLanguage(): Locale;
  setLanguage(locale: Locale): void;
}

/** Fields of createLanguageController. */
export interface CreateLanguageControllerOptions {
  readonly store: LanguagePreferenceStore;
  readonly sink: I18nSink;
}

/** Reads the persisted choice, falling back to the default locale. */
function readInitialLanguage(store: LanguagePreferenceStore): Locale {
  const stored: unknown = store.readLanguage();
  return isLocale(stored) ? stored : DEFAULT_LOCALE;
}

/**
 * Builds the language controller of the Preferences page: the
 * persisted choice read once, every later choice written through and
 * applied to the i18n instance. A choice that fails to apply is
 * still persisted - the instance is the renderer, the preference is
 * the truth, and a transient load failure does not erase a choice.
 */
export function createLanguageController(options: CreateLanguageControllerOptions): LanguageController {
  let current = readInitialLanguage(options.store);
  const apply = (locale: Locale): void => {
    options.store.writeLanguage(locale);
    void options.sink.changeLanguage(locale).catch(() => {
      // The load failure is narrated as language.load.failed (WARNING,
      // with the cause) by the sink adapter; the preference stays
      // written - the instance is the renderer, the preference is the
      // truth.
    });
  };
  // The initial persisted choice applies at boot, before the first
  // render - no string ever flashes in the wrong tongue.
  if (current !== DEFAULT_LOCALE) {
    apply(current);
  }
  return {
    getLanguage: () => current,
    setLanguage: (locale: Locale): void => {
      current = locale;
      apply(locale);
    },
  };
}
