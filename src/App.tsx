import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import { logEvent } from "./infrastructure/logging.ts";
import { observeHealth } from "./services/health.ts";
import type { HealthProbe } from "./services/health.ts";
import { PROBE_FAILED_CODE } from "./models/health.ts";
import type { HealthStatus } from "./models/health.ts";
import { matchRoute } from "./models/route.ts";
import type { ResolvedTheme } from "./models/theme.ts";
import type { ThemeController } from "./services/theme.ts";
import type { ToastService } from "./services/toast.ts";
import { LoadingState } from "./presentation/LoadingState.tsx";
import { PageShell } from "./presentation/PageShell.tsx";
import { LandingPage } from "./presentation/pages/LandingPage.tsx";
import { NotFoundPage } from "./presentation/pages/NotFoundPage.tsx";
import { ToastProvider, useToastService } from "./presentation/toast.tsx";

// Root component of the app shell. It carries no translatable copy:
// failure is exposed as a stable HealthErrorCode, rendered as a data
// attribute and pushed as a toast code; localized strings land with
// issue 04.

/** Props of the app shell root. */
export interface AppProps {
  readonly probe: HealthProbe;
  readonly theme: ThemeController;
  readonly toasts: ToastService;
}

/** Root component of the app shell, providing the toast region. */
export function App(props: AppProps): ReactElement {
  return (
    <ToastProvider service={props.toasts}>
      <AppShell probe={props.probe} theme={props.theme} />
    </ToastProvider>
  );
}

/** Props of the shell body under the toast provider. */
interface AppShellProps {
  readonly probe: HealthProbe;
  readonly theme: ThemeController;
}

/** The shell body: health probe, theme, route and page content. */
function AppShell(props: AppShellProps): ReactElement {
  const toasts = useToastService();
  const [health, setHealth] = useState<HealthStatus | undefined>(undefined);
  const [resolved, setResolved] = useState<ResolvedTheme>(props.theme.getResolved());
  const [pathname, setPathname] = useState(() => window.location.pathname);
  useEffect(
    () =>
      props.theme.subscribe((nextResolved) => {
        setResolved(nextResolved);
      }),
    [props.theme],
  );
  useEffect(() => {
    const onPopState = () => setPathname(window.location.pathname);
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);
  useEffect(
    () =>
      observeHealth({
        probe: props.probe,
        onStatus: setHealth,
        onProbeError: (error) => {
          // The probe failure is logged as a structured event with the
          // cause preserved, and surfaced as an error toast.
          logEvent({ level: "ERROR", event: "health.probe.failed", fields: { cause: String(error) } });
          toasts.push({ variant: "error", code: PROBE_FAILED_CODE });
        },
      }),
    [props.probe, toasts],
  );
  const route = matchRoute(pathname);
  useEffect(() => {
    logEvent({ level: "DEBUG", event: "route.matched", fields: { kind: route.kind, pathname } });
  }, [route.kind, pathname]);
  return (
    <div data-testid="app-shell" data-health={health?.status}>
      <PageShell resolved={resolved} theme={props.theme}>
        {health === undefined ? <LoadingState /> : route.kind === "landing" ? <LandingPage /> : <NotFoundPage />}
      </PageShell>
    </div>
  );
}
