import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

// In development the UI runs on Vite (port 5173) and forwards these paths to the
// server. In production the server serves the built UI itself, on one port.
export default defineConfig(({ mode }) => {
  // Read PORT from the repo-root .env, the same file the server uses.
  const env = loadEnv(mode, "../..", "");
  const server = `http://localhost:${env.PORT || 5000}`;
  return {
    plugins: [react()],
    server: {
      host: true,
      proxy: {
        "/api": server,
        "/stream": server,
        "/snapshots": server,
      },
    },
  };
});
