// The WCAG contrast model (item 42): the pure math of relative
// luminance and contrast ratios (WCAG 2.1, formulas as published -
// the linearized sRGB channels weighted 0.2126/0.7152/0.0722, the
// ratio (L1 + 0.05) / (L2 + 0.05)), plus the app's own declared pair
// contract: which CSS custom-property pairs must clear which
// threshold, in BOTH themes. The thresholds are the AA values:
// 4.5:1 for body text against its background, 3:1 for large text and
// for the focus indicator (a focus ring nobody can see is no focus
// ring). The harness reads the real src/index.css, extracts both
// theme blocks' variables and asserts every declared pair clears
// its threshold - the contrast is MEASURED against the shipped
// stylesheet, never claimed.

/** One sRGB color as its hex form #rrggbb, branded: only parseHexColor produces one. */
declare const HEX_COLOR_BRAND: unique symbol;
export type HexColor = string & { readonly [HEX_COLOR_BRAND]: true };

/**
 * Parses one #rrggbb hex color into the branded HexColor - the only
 * production boundary of the type. Anything else throws: a malformed
 * color is a loud failure, never a guess.
 */
export function parseHexColor(color: string): HexColor {
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) {
    throw new Error(`not a #rrggbb hex color: ${color}`);
  }
  return color as HexColor;
}

/** A WCAG contrast requirement of one foreground/background pair. */
export interface ContrastPair {
  /** The CSS custom property carrying the foreground color. */
  readonly foregroundVariable: string;
  /** The CSS custom property carrying the background color. */
  readonly backgroundVariable: string;
  /** The minimum WCAG ratio this pair must clear (AA: 4.5 body, 3 large/focus). */
  readonly minimumRatio: number;
  /** What this pair is, in one honest sentence. */
  readonly what: string;
}

/** The AA threshold for body text against its background. */
export const AA_TEXT_RATIO = 4.5;

/** The AA threshold for large text and for non-text indicators such as the focus ring. */
export const AA_LARGE_AND_INDICATOR_RATIO = 3;

/** WCAG 2.1 sRGB linearization: the channel breakpoint at or below which the linear segment applies. */
const WCAG_LINEAR_BREAKPOINT = 0.03928;

/** WCAG 2.1 sRGB linearization: the divisor of the linear segment below the breakpoint. */
const WCAG_LINEAR_DIVISOR = 12.92;

/** WCAG 2.1 sRGB linearization: the offset of the gamma segment above the breakpoint. */
const WCAG_GAMMA_OFFSET = 0.055;

/** WCAG 2.1 sRGB linearization: the base of the gamma segment above the breakpoint. */
const WCAG_GAMMA_BASE = 1.055;

/** WCAG 2.1 sRGB linearization: the exponent of the gamma segment above the breakpoint. */
const WCAG_GAMMA_EXPONENT = 2.4;

/** WCAG 2.1 relative luminance: the red channel's weight. */
const WCAG_LUMINANCE_RED = 0.2126;

/** WCAG 2.1 relative luminance: the green channel's weight. */
const WCAG_LUMINANCE_GREEN = 0.7152;

/** WCAG 2.1 relative luminance: the blue channel's weight. */
const WCAG_LUMINANCE_BLUE = 0.0722;

/** WCAG 2.1 contrast ratio: the offset added to both luminances. */
const WCAG_RATIO_OFFSET = 0.05;

/**
 * The app's declared contrast contract: every pair the shipped UI
 * actually paints, in both themes. The variables are the ones
 * src/index.css declares per theme block; a pair added to the
 * stylesheet joins this list or the harness does not vouch for it.
 */
export const CONTRAST_PAIRS: readonly ContrastPair[] = [
  { foregroundVariable: "--page-foreground", backgroundVariable: "--page-background", minimumRatio: AA_TEXT_RATIO, what: "the body copy on the page" },
  { foregroundVariable: "--surface-foreground", backgroundVariable: "--surface-background", minimumRatio: AA_TEXT_RATIO, what: "the header, footer and panel copy on their surfaces" },
  { foregroundVariable: "--accent-foreground", backgroundVariable: "--accent", minimumRatio: AA_TEXT_RATIO, what: "the label on the accent buttons" },
  { foregroundVariable: "--accent", backgroundVariable: "--page-background", minimumRatio: AA_TEXT_RATIO, what: "the accent used as copy (links, current entries) on the page" },
  { foregroundVariable: "--accent", backgroundVariable: "--surface-background", minimumRatio: AA_TEXT_RATIO, what: "the accent used as copy on the panels and toasts" },
  { foregroundVariable: "--error", backgroundVariable: "--page-background", minimumRatio: AA_TEXT_RATIO, what: "the error copy on the page" },
  { foregroundVariable: "--error", backgroundVariable: "--surface-background", minimumRatio: AA_TEXT_RATIO, what: "the error copy on the panels and toasts" },
  { foregroundVariable: "--focus-ring", backgroundVariable: "--page-background", minimumRatio: AA_LARGE_AND_INDICATOR_RATIO, what: "the focus ring on the page" },
  { foregroundVariable: "--focus-ring", backgroundVariable: "--surface-background", minimumRatio: AA_LARGE_AND_INDICATOR_RATIO, what: "the focus ring on the panels and toasts" },
];

/** The theme blocks the contract reads: light is the bare :root, dark is its data-theme override. */
export const THEME_BLOCK_PATTERN = /:root(?:\[data-theme="([^"]*)"\])?\s*\{([^}]*)\}/g;

/** A theme's custom properties, keyed by their variable names. */
export type ThemeVariables = Readonly<Record<string, HexColor>>;

/** Fields of themeVariablesOf. */
export interface ThemeVariablesOfOptions {
  /** The stylesheet source, exactly as shipped. */
  readonly css: string;
}

/**
 * Extracts every theme block's custom properties from the shipped
 * stylesheet: the bare :root block is the light theme and every
 * :root[data-theme="..."] block overrides it (a variable the dark
 * block does not redeclare is INHERITED from the light one, exactly
 * as the cascade behaves - the measured map is the effective theme).
 * The map is total: the light block's declarations are the base,
 * the dark block's declarations replace them one by one.
 */
export function themeVariablesOf(options: ThemeVariablesOfOptions): Readonly<Record<string, ThemeVariables>> {
  const themes: Record<string, Record<string, HexColor>> = {};
  let base: Record<string, HexColor> = {};
  for (const match of options.css.matchAll(THEME_BLOCK_PATTERN)) {
    const themeName = match[1] ?? "light";
    const block = match[2] ?? "";
    const variables: Record<string, HexColor> = {};
    for (const declaration of block.matchAll(/(--[a-z-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/g)) {
      const name = declaration[1];
      const value = declaration[2];
      if (name !== undefined && value !== undefined) {
        variables[name] = parseHexColor(value.toLowerCase());
      }
    }
    if (themeName === "light") {
      base = variables;
      themes[themeName] = variables;
      continue;
    }
    themes[themeName] = { ...base, ...variables };
  }
  return themes;
}

/** Linearizes one sRGB channel per the WCAG formula. */
function linearChannel(value: number): number {
  return value <= WCAG_LINEAR_BREAKPOINT
    ? value / WCAG_LINEAR_DIVISOR
    : ((value + WCAG_GAMMA_OFFSET) / WCAG_GAMMA_BASE) ** WCAG_GAMMA_EXPONENT;
}

/**
 * The relative luminance of one hex color, WCAG 2.1's own formula.
 * The color arrives branded (parseHexColor validated it), so the math
 * runs without a runtime guard.
 */
export function relativeLuminance(color: HexColor): number {
  const red = linearChannel(Number.parseInt(color.slice(1, 3), 16) / 255);
  const green = linearChannel(Number.parseInt(color.slice(3, 5), 16) / 255);
  const blue = linearChannel(Number.parseInt(color.slice(5, 7), 16) / 255);
  return WCAG_LUMINANCE_RED * red + WCAG_LUMINANCE_GREEN * green + WCAG_LUMINANCE_BLUE * blue;
}

/** Fields of contrastRatio. */
export interface ContrastRatioOptions {
  /** The foreground color of the pair. */
  readonly foreground: HexColor;
  /** The background color of the pair. */
  readonly background: HexColor;
}

/** The WCAG contrast ratio of two hex colors: (L1 + offset) / (L2 + offset), lighter first. */
export function contrastRatio(options: ContrastRatioOptions): number {
  const first = relativeLuminance(options.foreground);
  const second = relativeLuminance(options.background);
  const lighter = Math.max(first, second);
  const darker = Math.min(first, second);
  return (lighter + WCAG_RATIO_OFFSET) / (darker + WCAG_RATIO_OFFSET);
}

/** Fields of one measured pair result. */
export interface MeasuredPair {
  readonly pair: ContrastPair;
  readonly foreground: HexColor;
  readonly background: HexColor;
  readonly ratio: number;
  readonly passes: boolean;
}

/** Fields of measureTheme. */
export interface MeasureThemeOptions {
  /** The effective variables of one theme, as themeVariablesOf extracted them. */
  readonly variables: ThemeVariables;
}

/**
 * Measures every declared pair of one theme. A pair whose variable is
 * missing from the block throws: an undeclared color is a broken
 * theme, never a skipped check.
 */
export function measureTheme(options: MeasureThemeOptions): readonly MeasuredPair[] {
  return CONTRAST_PAIRS.map((pair) => {
    const foreground = options.variables[pair.foregroundVariable];
    const background = options.variables[pair.backgroundVariable];
    if (foreground === undefined) {
      throw new Error(`${pair.foregroundVariable} is not declared in this theme`);
    }
    if (background === undefined) {
      throw new Error(`${pair.backgroundVariable} is not declared in this theme`);
    }
    const ratio = contrastRatio({ foreground, background });
    return { pair, foreground, background, ratio, passes: ratio >= pair.minimumRatio };
  });
}
