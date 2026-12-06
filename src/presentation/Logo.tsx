import type { ReactElement } from "react";
import { BRAND_NAME } from "../models/brand.ts";
import type { ResolvedTheme } from "../models/theme.ts";

// The logo family (issue 09): one layered-bars mark in a light and a
// dark variant, picked from the resolved theme, plus the standalone
// favicon.svg in src/public. The mark is decorative geometry with the
// brand name as its accessible name.

/** Color palette of one logo variant. */
interface LogoPalette {
  readonly base: string;
  readonly accent: string;
}

/** The logo palettes, one per resolved theme. */
const LOGO_PALETTES: Record<ResolvedTheme, LogoPalette> = {
  light: { base: "#0f172a", accent: "#15803d" },
  dark: { base: "#f1f5f9", accent: "#4ade80" },
};

/** Props of the Logo component. */
export interface LogoProps {
  readonly resolved: ResolvedTheme;
}

/** The layered-bars logo mark in the variant of the resolved theme. */
export function Logo(props: LogoProps): ReactElement {
  const palette = LOGO_PALETTES[props.resolved];
  return (
    <svg role="img" aria-label={BRAND_NAME} width={32} height={32} viewBox="0 0 32 32">
      <polygon points="16,4 28,10 16,16 4,10" fill={palette.accent} />
      <polygon points="4,16 16,22 28,16" fill="none" stroke={palette.base} strokeWidth={2} />
      <polygon points="4,22 16,28 28,22" fill="none" stroke={palette.base} strokeWidth={2} />
    </svg>
  );
}
