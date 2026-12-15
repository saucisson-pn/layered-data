import { logEvent } from "./logging.ts";
import type { I18nSink, LanguagePreferenceStore } from "../services/language.ts";
import type { Locale } from "../models/i18n.ts";

// Browser adapters of the language ports (item 46, ADR-0110):
// localStorage for the persisted preference, the i18n instance for
// applying the choice. I/O lives here only; the choice rules are pure
// in the services layer.

/** The storage key of the persisted language choice. */
export const LANGUAGE_STORAGE_KEY = "language";

/** Minimal storage surface the adapter needs (window.localStorage). */
export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** Minimal i18n instance surface the sink adapter needs. */
export interface I18nInstance {
  changeLanguage(locale: Locale): Promise<unknown>;
}

/** Fields of createLocalStorageLanguageStore. */
export interface CreateLocalStorageLanguageStoreOptions {
  readonly storage: KeyValueStorage;
}

/**
 * Builds the LanguagePreferenceStore over a key-value storage. A
 * storage that throws (private mode, disabled cookies) degrades to a
 * read-only store: the choice is simply not persisted, logged as a
 * WARNING - the same rule as the theme store.
 */
export function createLocalStorageLanguageStore(options: CreateLocalStorageLanguageStoreOptions): LanguagePreferenceStore {
  const { storage } = options;
  return {
    readLanguage(): unknown {
      try {
        return storage.getItem(LANGUAGE_STORAGE_KEY);
      } catch (error) {
        logEvent({ level: "WARNING", event: "language.storage.unavailable", fields: { cause: String(error) } });
        return null;
      }
    },
    writeLanguage(locale: Locale): void {
      try {
        storage.setItem(LANGUAGE_STORAGE_KEY, locale);
      } catch (error) {
        logEvent({ level: "WARNING", event: "language.storage.unavailable", fields: { cause: String(error) } });
      }
    },
  };
}

/** Fields of createI18nSink. */
export interface CreateI18nSinkOptions {
  readonly instance: I18nInstance;
}

/** Builds the I18nSink over the app's one i18n instance. */
export function createI18nSink(options: CreateI18nSinkOptions): I18nSink {
  return {
    changeLanguage(locale: Locale): Promise<unknown> {
      logEvent({ level: "DEBUG", event: "language.changed", fields: { locale } });
      return options.instance.changeLanguage(locale).catch((error: unknown) => {
        logEvent({ level: "WARNING", event: "language.load.failed", fields: { locale, cause: String(error) } });
        throw error;
      });
    },
  };
}
