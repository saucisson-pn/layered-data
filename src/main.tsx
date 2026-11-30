import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./infrastructure/App.tsx";

// Composition root of the workshop frontend: the only place adapters
// and wiring meet (ADR-0008 B5).
const container = document.getElementById("root");
if (container === null) {
  throw new Error("missing #root element in src/index.html");
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
