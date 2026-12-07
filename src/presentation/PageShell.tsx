import type { ReactElement, ReactNode } from "react";
import { BRAND_NAME } from "../models/brand.ts";
import { PAGE_CONTAINER_MAX_WIDTH_PX } from "../models/layout.ts";
import type { ResolvedTheme } from "../models/theme.ts";
import type { AuthState } from "../models/auth.ts";
import type { ThemeController } from "../services/theme.ts";
import { AuthPanel } from "./AuthPanel.tsx";
import { Logo } from "./Logo.tsx";
import { ThemePicker } from "./ThemePicker.tsx";

// The common page shell (issue 09): header with the logo and the theme
// picker, and a main container with the one uniform page width shared
// by every page - the common background comes from the theme variables
// on <html data-theme>, so every page (NotFound included) sits on it.
// The footer carries the build version (issue 24), injected at build
// time by vite.config.ts from the package manifest; like the brand
// name it is product identity, not translatable copy.

/** Props of the PageShell component. */
export interface PageShellProps {
  readonly resolved: ResolvedTheme;
  readonly theme: ThemeController;
  readonly auth: AuthState;
  readonly children: ReactNode;
}

/** The common page shell wrapping every routed page. */
export function PageShell(props: PageShellProps): ReactElement {
  return (
    <div className="page-shell" data-testid="page-shell">
      <header className="page-shell__header">
        <a href="/" aria-label={BRAND_NAME}>
          <Logo resolved={props.resolved} />
        </a>
        <ThemePicker theme={props.theme} />
        <AuthPanel auth={props.auth} />
      </header>
      <main className="page-shell__main" style={{ maxWidth: PAGE_CONTAINER_MAX_WIDTH_PX }}>
        {props.children}
      </main>
      <footer className="page-shell__footer" data-testid="page-shell-footer">
        {BRAND_NAME} v{__APP_VERSION__}
      </footer>
    </div>
  );
}
