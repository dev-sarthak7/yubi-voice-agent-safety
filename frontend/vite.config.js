import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * Vite config for the dashboard.
 *
 * In dev, /api is proxied to the backend (default http://localhost:4000) so the
 * SPA talks to REAL data. In production the app is built to frontend/dist and
 * served by the API's static handler (see src/api/app.js), so no separate web
 * server is strictly required - though the provided nginx container is an option.
 */
export default defineConfig({
  root: __dirname,
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: process.env.VITE_API_TARGET ?? "http://localhost:4000",
        changeOrigin: true,
      },
      "/healthz": { target: process.env.VITE_API_TARGET ?? "http://localhost:4000", changeOrigin: true },
      "/readyz": { target: process.env.VITE_API_TARGET ?? "http://localhost:4000", changeOrigin: true },
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});
