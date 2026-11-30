import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The Vite root is src/ so the scaffold adds no other root entry than
// the directories it declares in allowed-root.txt (ADR-0012).
export default defineConfig({
  root: "src",
  plugins: [react()],
  build: {
    outDir: "../dist",
    emptyOutDir: true,
  },
});
