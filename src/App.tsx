import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import type { HealthStatus } from "./models/health";
import { probeHealth } from "./services/health";
import type { HealthProbe } from "./services/health";

// Root component of the app shell. It carries no user-facing copy yet:
// translatable strings land with the i18n plumbing of issue 04, so the
// shell only exposes the probe result as a data attribute.
export function App(props: { readonly probe: HealthProbe }): ReactElement {
  const [health, setHealth] = useState<HealthStatus | undefined>(undefined);
  useEffect(() => {
    let cancelled = false;
    void probeHealth(props.probe).then(
      (status) => {
        if (!cancelled) setHealth(status);
      },
      () => {
        if (!cancelled) setHealth({ status: "error", message: "probe failed" });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [props.probe]);
  return <div data-testid="app-shell" data-health={health?.status} />;
}
