import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The Vite root is src/ so the repository root stays exactly the
// allowed-root.txt inventory (no index.html at the root). The dev
// server proxies API calls to the Node server on its loopback address;
// HOST and PORT default to the server's own defaults (127.0.0.1:4173).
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
