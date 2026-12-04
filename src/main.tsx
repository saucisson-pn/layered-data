import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { createHealthClient } from "./infrastructure/api/healthClient";

// Composition root: the only place adapters are constructed and wired.
const container = document.getElementById("root");
if (container === null) {
  throw new Error("missing #root container");
}
const probe = createHealthClient(window.location.origin);
createRoot(container).render(
  <StrictMode>
    <App probe={probe} />
  </StrictMode>,
);
