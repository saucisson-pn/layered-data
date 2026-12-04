import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import { logEvent } from "./infrastructure/logging.ts";
import { observeHealth } from "./services/health.ts";
import type { HealthProbe } from "./services/health.ts";
import type { HealthStatus } from "./models/health.ts";

// Root component of the app shell. It carries no translatable copy:
// failure is exposed as a stable HealthErrorCode and rendered as a data
// attribute only; localized strings land with issue 04.

/** Root component of the app shell, driven by a HealthProbe port. */
export function App(props: { readonly probe: HealthProbe }): ReactElement {
  const [health, setHealth] = useState<HealthStatus | undefined>(undefined);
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
  return <div data-testid="app-shell" data-health={health?.status} />;
}
