import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import { logEvent } from "./infrastructure/logging.ts";
import { observeHealth } from "./services/health.ts";
import type { HealthProbe } from "./services/health.ts";
import type { HealthStatus } from "./models/health.ts";
import { useAppTranslation } from "./presentation/i18n.ts";
import type { ThemeController } from "./services/theme.ts";

// Root component of the app shell. Its copy is localized through the
// i18n plumbing of issue 04; the t() keys are string literals so the
// extraction gate can see them, and a failure stays exposed as a stable
// HealthErrorCode in the data attribute as well.

/** Props of the app shell root. */
export interface AppProps {
  readonly probe: HealthProbe;
  readonly theme: ThemeController;
}

/** Root component of the app shell, driven by a HealthProbe port. */
export function App(props: AppProps): ReactElement {
  const [health, setHealth] = useState<HealthStatus | undefined>(undefined);
  const { t } = useAppTranslation();
  useEffect(
    () =>
      observeHealth({
        probe: props.probe,
        onStatus: setHealth,
        onProbeError: (error) => {
          // The probe failure is logged as a structured event with the
          // cause preserved.
          logEvent({ level: "ERROR", event: "health.probe.failed", fields: { cause: String(error) } });
        },
      }),
    [props.probe],
  );
  const label =
    health === undefined
      ? t("app.health.loading")
      : health.status === "ok"
        ? t("app.health.ok")
        : t("app.health.error");
  return (
    <div data-testid="app-shell" data-health={health?.status}>
      <span data-testid="app-health-label">{label}</span>
    </div>
  );
}
