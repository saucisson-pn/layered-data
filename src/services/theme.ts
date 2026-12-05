import { DEFAULT_THEME_CHOICE, isThemeChoice, resolveTheme } from "../models/theme.ts";
import type { ResolvedTheme, ThemeChoice } from "../models/theme.ts";

// Theme orchestration (issue 09): pure logic over two ports - the
// persisted preference and the operating-system color scheme. The DOM
// effects (storage, matchMedia, applying the theme class) live in
// infrastructure, behind these interfaces.

/** Port: the persisted theme preference. */
export interface ThemePreferenceStore {
  readChoice(): unknown;
  writeChoice(choice: ThemeChoice): void;
}

/** Port: the operating-system color-scheme preference. */
export interface SystemTheme {
  isDark(): boolean;
  subscribe(onChange: () => void): () => void;
}

/** Listener notified whenever the resolved theme changes. */
export type ThemeListener = (resolved: ResolvedTheme, choice: ThemeChoice) => void;

/** The theme controller handed to the presentation layer. */
export interface ThemeController {
  getChoice(): ThemeChoice;
  getResolved(): ResolvedTheme;
  setChoice(choice: ThemeChoice): void;
  subscribe(listener: ThemeListener): () => void;
}

/** Fields of createThemeController. */
export interface CreateThemeControllerOptions {
  readonly store: ThemePreferenceStore;
  readonly system: SystemTheme;
  readonly onResolved: (resolved: ResolvedTheme) => void;
}

/** Reads the persisted choice, falling back to the default choice. */
function readInitialChoice(store: ThemePreferenceStore): ThemeChoice {
  const stored: unknown = store.readChoice();
  return isThemeChoice(stored) ? stored : DEFAULT_THEME_CHOICE;
}

/**
 * Creates the theme controller: resolves the initial choice against the
 * system preference, applies it through onResolved, persists every
 * explicit choice, and re-resolves when the system preference changes.
 */
export function createThemeController(options: CreateThemeControllerOptions): ThemeController {
  const listeners = new Set<ThemeListener>();
  let choice = readInitialChoice(options.store);
  let resolved = resolveTheme({ choice, systemDark: options.system.isDark() });
  options.onResolved(resolved);

  function emit(): void {
    for (const listener of listeners) listener(resolved, choice);
  }

  // The system subscription lives as long as the page: the controller
  // is an application singleton, so it needs no teardown.
  options.system.subscribe(() => {
    const next = resolveTheme({ choice, systemDark: options.system.isDark() });
    if (next === resolved) return;
    resolved = next;
    options.onResolved(resolved);
    emit();
  });

  return {
    getChoice: () => choice,
    getResolved: () => resolved,
    setChoice(next: ThemeChoice): void {
      options.store.writeChoice(next);
      choice = next;
      const nextResolved = resolveTheme({ choice, systemDark: options.system.isDark() });
      if (nextResolved !== resolved) {
        resolved = nextResolved;
        options.onResolved(resolved);
      }
      emit();
    },
    subscribe(listener: ThemeListener): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
