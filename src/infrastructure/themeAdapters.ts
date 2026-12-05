import { THEME_STORAGE_KEY } from "../models/theme.ts";
import type { ResolvedTheme } from "../models/theme.ts";
import type { SystemTheme, ThemePreferenceStore } from "../services/theme.ts";
import type { ThemeChoice } from "../models/theme.ts";
import { logEvent } from "./logging.ts";

// Browser adapters of the theme ports (issue 09): localStorage for the
// persisted preference, matchMedia for the operating-system color
// scheme, and the document effect applying the resolved theme. I/O
// lives here only; the resolution rules are pure in the services layer.

/** The media query driving the system dark preference. */
export const SYSTEM_DARK_QUERY = "(prefers-color-scheme: dark)";

/** Minimal storage surface the adapter needs (window.localStorage). */
export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** Minimal media-query surface the adapter needs (window.matchMedia). */
export interface MediaQuery {
  readonly matches: boolean;
  addEventListener(type: "change", listener: () => void): void;
  removeEventListener(type: "change", listener: () => void): void;
}

/** Fields of createLocalStorageThemeStore. */
export interface CreateLocalStorageThemeStoreOptions {
  readonly storage: KeyValueStorage;
}

/**
 * Builds the ThemePreferenceStore over a key-value storage. A storage
 * that throws (private mode, disabled cookies) degrades to a read-only
 * store: the choice is simply not persisted, logged as a WARNING.
 */
export function createLocalStorageThemeStore(options: CreateLocalStorageThemeStoreOptions): ThemePreferenceStore {
  const { storage } = options;
  return {
    readChoice(): unknown {
      try {
        return storage.getItem(THEME_STORAGE_KEY);
      } catch (error) {
        logEvent({ level: "WARNING", event: "theme.storage.unavailable", fields: { cause: String(error) } });
        return null;
      }
    },
    writeChoice(choice: ThemeChoice): void {
      try {
        storage.setItem(THEME_STORAGE_KEY, choice);
      } catch (error) {
        logEvent({ level: "WARNING", event: "theme.storage.unavailable", fields: { cause: String(error) } });
      }
    },
  };
}

/** Fields of createSystemTheme. */
export interface CreateSystemThemeOptions {
  readonly media: MediaQuery;
}

/**
 * Builds the SystemTheme port over a media query: the current match and
 * a change subscription driving live system-preference switches.
 */
export function createSystemTheme(options: CreateSystemThemeOptions): SystemTheme {
  const { media } = options;
  return {
    isDark: () => media.matches,
    subscribe(onChange: () => void): () => void {
      media.addEventListener("change", onChange);
      return () => {
        media.removeEventListener("change", onChange);
      };
    },
  };
}

/** Fields of applyResolvedTheme. */
export interface ApplyResolvedThemeOptions {
  readonly resolved: ResolvedTheme;
  readonly root: HTMLElement;
}

/**
 * Applies the resolved theme on the document root: the data attribute
 * the stylesheet keys on, and the native color-scheme for form
 * controls and scrollbars.
 */
export function applyResolvedTheme(options: ApplyResolvedThemeOptions): void {
  options.root.dataset.theme = options.resolved;
  options.root.style.colorScheme = options.resolved;
}
