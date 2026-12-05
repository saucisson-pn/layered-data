import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { CONSOLE_SINK, logEvent, setLogSink } from "./infrastructure/logging.ts";
import { createFetchResourceLoader, initI18n } from "./infrastructure/i18n.ts";
import { createHealthClient } from "./infrastructure/api/healthClient.ts";
import { parseBaseUrl } from "./models/url.ts";

// Composition root: the only place adapters are constructed and wired,
// including the log rendering (the console sink) and the i18n instance
// (initialized before the first render, so no string ever flashes
// untranslated).
setLogSink(CONSOLE_SINK);
const baseUrl = parseBaseUrl(window.location.origin);
initI18n({ loader: createFetchResourceLoader({ baseUrl }) })
  .then(() => {
    const container = document.getElementById("root");
    if (container === null) {
      throw new Error("missing #root container");
    }
    const probe = createHealthClient({ baseUrl });
    createRoot(container).render(
      <StrictMode>
        <App probe={probe} />
      </StrictMode>,
    );
  })
  .catch((error: unknown) => {
    logEvent({ level: "ERROR", event: "i18n.init.failed", fields: { cause: String(error) } });
    throw error;
  });
