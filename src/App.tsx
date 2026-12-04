import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import type { HealthStatus } from "./models/health.ts";
import { probeHealth } from "./services/health.ts";
import type { HealthProbe } from "./services/health.ts";

// Root component of the app shell. It carries no translatable copy:
// failure is exposed as a stable HealthErrorCode and rendered as a data
// attribute only; localized strings land with issue 04.

/** Root component of the app shell, driven by a HealthProbe port. */
export function App(props: { readonly probe: HealthProbe }): ReactElement {
  const [health, setHealth] = useState<HealthStatus | undefined>(undefined);
  useEffect(() => {
    let cancelled = false;
    void probeHealth(props.probe).then(
      (status) => {
        if (!cancelled) setHealth(status);
      },
      (error: unknown) => {
        // The probe failure is logged with its cause chain preserved,
        // then surfaced as the stable code "probe-failed".
        console.error("health.probe.failed", error);
        if (!cancelled) setHealth({ status: "error", code: "probe-failed" });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [props.probe]);
  return <div data-testid="app-shell" data-health={health?.status} />;
}
