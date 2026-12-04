import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The Vite root is src/ so the repository root stays exactly the
// allowed-root.txt inventory (no index.html at the root). The dev
// server proxies API calls to the Node server on its default loopback
// address; the port mirrors DEFAULT_PORT in server/models/settings.ts
// (kept in sync by the structure of issue 02: both default to 4173 and
// both read the PORT environment variable).
const SERVER_HOST = process.env.HOST ?? "127.0.0.1";
const SERVER_PORT = process.env.PORT ?? "4173";

export default defineConfig({
  root: "src",
  plugins: [react()],
  build: {
    outDir: "../dist",
    emptyOutDir: true,
  },
  server: {
    proxy: {
      "/api": `http://${SERVER_HOST}:${SERVER_PORT}`,
    },
  },
});
