// Domain model of the visual theme (issue 09): the selectable choices
// of the theme picker and the pure rules resolving a choice to the
// theme actually applied on the document. The domain layer imports
// nothing from the application: no React, no Node, no services.

/** The selectable choices of the theme picker; "system" follows the OS. */
export type ThemeChoice = "light" | "dark" | "system";

/** The closed set of theme choices, single-sourced. */
export const THEME_CHOICES: readonly ThemeChoice[] = ["light", "dark", "system"];

/** The theme actually applied to the document. */
export type ResolvedTheme = "light" | "dark";

/** The closed set of resolved themes, single-sourced. */
export const RESOLVED_THEMES: readonly ResolvedTheme[] = ["light", "dark"];

/** The choice applied when no valid preference is persisted. */
export const DEFAULT_THEME_CHOICE: ThemeChoice = "system";

/** The storage key of the persisted theme preference. */
export const THEME_STORAGE_KEY = "layered-data-theme";

/** The stable code of the theme picker's accessible label. */
export const THEME_PICKER_LABEL_CODE = "theme.picker.label";

/** Fields of the resolveTheme rule. */
export interface ResolveThemeOptions {
  readonly choice: ThemeChoice;
  readonly systemDark: boolean;
}

/**
 * Type guard narrowing an unknown persisted value to ThemeChoice.
 */
export function isThemeChoice(value: unknown): value is ThemeChoice {
  // Justification: includes() on the closed set narrows the string to ThemeChoice.
  return typeof value === "string" && THEME_CHOICES.includes(value as ThemeChoice);
}

/**
 * Pure resolution rule: a choice resolves to the document theme. An
 * explicit light/dark choice always wins; "system" resolves through the
 * operating-system preference.
 */
export function resolveTheme(options: ResolveThemeOptions): ResolvedTheme {
  switch (options.choice) {
    case "light":
      return "light";
    case "dark":
      return "dark";
    case "system":
      return options.systemDark ? "dark" : "light";
  }
}
