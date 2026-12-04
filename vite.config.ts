import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { DEFAULT_HOST, DEFAULT_PORT } from "./server/models/settings.ts";

// The Vite root is src/ so the repository root stays exactly the
// allowed-root.txt inventory (no index.html at the root). The dev
// server proxies API calls to the Node server on its default address.
export default defineConfig({
  root: "src",
  plugins: [react()],
  build: {
    outDir: "../dist",
    emptyOutDir: true,
  },
  server: {
    proxy: {
      "/api": `http://${DEFAULT_HOST}:${DEFAULT_PORT}`,
    },
  },
});
