import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import { logEvent } from "./infrastructure/logging.ts";
import { observeHealth } from "./services/health.ts";
import type { HealthProbe } from "./services/health.ts";
import type { HealthStatus } from "./models/health.ts";
import { useAppTranslation } from "./presentation/i18n.ts";

// Root component of the app shell. Its copy is localized through the
// i18n plumbing of issue 04; failure stays exposed as a stable
// HealthErrorCode in the data attribute as well.

/** The locale key of the health label for one observed status. */
function healthLabelKey(status: HealthStatus | undefined): string {
  if (status === undefined) return "app.health.loading";
  return status.status === "ok" ? "app.health.ok" : "app.health.error";
}

/** Root component of the app shell, driven by a HealthProbe port. */
export function App(props: { readonly probe: HealthProbe }): ReactElement {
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
  return (
    <div data-testid="app-shell" data-health={health?.status}>
      <span data-testid="app-health-label">{t(healthLabelKey(health))}</span>
    </div>
  );
}
