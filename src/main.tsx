import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { App } from "./App.tsx";
import { ErrorBoundary } from "./presentation/ErrorBoundary.tsx";
import { CONSOLE_SINK, logEvent, setLogSink } from "./infrastructure/logging.ts";
import { createHealthClient } from "./infrastructure/api/healthClient.ts";
import {
  SYSTEM_DARK_QUERY,
  applyResolvedTheme,
  createLocalStorageThemeStore,
  createSystemTheme,
} from "./infrastructure/themeAdapters.ts";
import { parseBaseUrl } from "./models/url.ts";
import { createThemeController } from "./services/theme.ts";
import type { ThemeController } from "./services/theme.ts";
import { createToastService } from "./services/toast.ts";

// Composition root: the only place adapters are constructed and wired,
// including the log rendering (the console sink) and the theme
// controller applying the resolved theme on the document root.
setLogSink(CONSOLE_SINK);
const container = document.getElementById("root");
if (container === null) {
  throw new Error("missing #root container");
}
const probe = createHealthClient({ baseUrl: parseBaseUrl(window.location.origin) });
const toasts = createToastService();
const theme: ThemeController = createThemeController({
  store: createLocalStorageThemeStore({ storage: window.localStorage }),
  system: createSystemTheme({ media: window.matchMedia(SYSTEM_DARK_QUERY) }),
  onResolved: (resolved) => {
    applyResolvedTheme({ resolved, root: document.documentElement });
    logEvent({ level: "DEBUG", event: "theme.applied", fields: { resolved } });
  },
});
createRoot(container).render(
  <StrictMode>
    <ErrorBoundary>
      <App probe={probe} theme={theme} toasts={toasts} />
    </ErrorBoundary>
  </StrictMode>,
);
