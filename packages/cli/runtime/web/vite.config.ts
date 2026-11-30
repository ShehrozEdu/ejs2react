import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The Express server (apps/server) answers /api. In development Vite proxies
// to it, so the session cookie stays on one origin.
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/api": "http://localhost:__SERVER_PORT__",
    },
  },
});
