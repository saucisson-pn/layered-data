import type { ReactElement, ReactNode } from "react";
import { BRAND_NAME } from "../models/brand.ts";
import { PAGE_CONTAINER_MAX_WIDTH_PX } from "../models/layout.ts";
import { pathname } from "../models/route.ts";
import type { MenuEntry, Pathname } from "../models/route.ts";
import { ZONE_GROUPS } from "../models/zones.ts";
import type { Zone } from "../models/zones.ts";
import type { ResolvedTheme } from "../models/theme.ts";
import type { AuthState } from "../models/auth.ts";
import type { ThemeController } from "../services/theme.ts";
import { useAppTranslation } from "./i18n.ts";
import { AuthPanel } from "./AuthPanel.tsx";
import { Logo } from "./Logo.tsx";
import { ThemePicker } from "./ThemePicker.tsx";

// The common page shell (issue 09, extended by items 38 and 46):
// header with the logo, the ZONE navigation of ADR-0110 (the Discover
// group and the Workshop group, each its own labeled nav - exactly one
// entry carries aria-current, derived from the route itself), the
// theme picker and the account menu; a main container with the one
// uniform page width shared by every page; the footer carries the
// build version (issue 24), injected at build time by vite.config.ts
// from the package manifest; like the brand name it is product
// identity, not translatable copy.

/** The main landmark's id - the skip link's target, one name for both ends (item 42). */
const MAIN_CONTENT_ID = "main-content";

/** Fields of zoneLabelOf. */
interface ZoneLabelOfOptions {
  readonly zone: Exclude<Zone, "landing">;
  readonly t: (key: "menu.zone.discover" | "menu.zone.workshop") => string;
}

/** The zone group label keys: literal t() calls, so the extraction gate sees them. */
function zoneLabelOf(options: ZoneLabelOfOptions): string {
  switch (options.zone) {
    case "discover":
      return options.t("menu.zone.discover");
    case "workshop":
      return options.t("menu.zone.workshop");
    default: {
      const unreachable: never = options.zone;
      return String(unreachable);
    }
  }
}

/** The href of one menu entry. */
const MENU_HREFS: Readonly<Record<MenuEntry, Pathname>> = {
  hierarchy: pathname("/hierarchy"),
  formalisms: pathname("/formalisms"),
  filiation: pathname("/filiation"),
  tutorial: pathname("/tutorial"),
  views: pathname("/views"),
  install: pathname("/install"),
  workshop: pathname("/workshop"),
  editor: pathname("/editor"),
};

/** Props of the PageShell component. */
export interface PageShellProps {
  readonly resolved: ResolvedTheme;
  readonly theme: ThemeController;
  readonly auth: AuthState;
  /** The route's own active menu entry, null outside the public pages (item 38). */
  readonly activeMenuEntry: MenuEntry | null;
  readonly children: ReactNode;
}

/** The common page shell wrapping every routed page. */
export function PageShell(props: PageShellProps): ReactElement {
  const { t } = useAppTranslation();
  // The labels are literal t() calls - the i18n gate reads them from
  // the source, computed keys would be invisible to it.
  const labels: Readonly<Record<MenuEntry, string>> = {
    hierarchy: t("menu.hierarchy"),
    formalisms: t("menu.formalisms"),
    filiation: t("menu.filiation"),
    tutorial: t("menu.tutorial"),
    views: t("menu.views"),
    install: t("menu.install"),
    workshop: t("menu.workshop"),
    editor: t("menu.editor"),
  };
  return (
    <div className="page-shell" data-testid="page-shell">
      {/* The skip link: the first focusable element, the keyboard user's door past the header (item 42). */}
      <a href={`#${MAIN_CONTENT_ID}`} className="skip-link">
        {t("menu.skip")}
      </a>
      <header className="page-shell__header">
        <a href="/" aria-label={BRAND_NAME}>
          <Logo resolved={props.resolved} />
        </a>
        {/* The zone navigation of ADR-0110: one labeled nav per zone, the
            entries grouped by what they are - public browsing first, the
            work tools second. */}
        {ZONE_GROUPS.map((group) => (
          <nav
            key={group.zone}
            className="page-shell__nav"
            aria-label={zoneLabelOf({ zone: group.zone, t })}
          >
            <span className="page-shell__zone-label">{zoneLabelOf({ zone: group.zone, t })}</span>
            {group.entries.map((entry) => (
              <a
                key={entry}
                href={MENU_HREFS[entry]}
                className="page-shell__nav-link"
                aria-current={props.activeMenuEntry === entry ? "page" : undefined}
              >
                {labels[entry]}
              </a>
            ))}
          </nav>
        ))}
        <ThemePicker theme={props.theme} />
        <AuthPanel auth={props.auth} />
      </header>
      <main id={MAIN_CONTENT_ID} className="page-shell__main" style={{ maxWidth: PAGE_CONTAINER_MAX_WIDTH_PX }}>
        {props.children}
      </main>
      <footer className="page-shell__footer" data-testid="page-shell-footer">
        {BRAND_NAME} v{__APP_VERSION__}
      </footer>
    </div>
  );
}
