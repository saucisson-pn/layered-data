import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { CONSOLE_SINK, setLogSink } from "./infrastructure/logging.ts";
import { createHealthClient } from "./infrastructure/api/healthClient.ts";
import { parseBaseUrl } from "./models/url.ts";

// Composition root: the only place adapters are constructed and wired,
// including the log rendering (the console sink).
setLogSink(CONSOLE_SINK);
const container = document.getElementById("root");
if (container === null) {
  throw new Error("missing #root container");
}
const probe = createHealthClient({ baseUrl: parseBaseUrl(window.location.origin) });
createRoot(container).render(
  <StrictMode>
    <App probe={probe} />
  </StrictMode>,
);
