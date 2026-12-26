import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The Express server (apps/server) answers /api. In development Vite proxies
// to it, so the session cookie stays on one origin.
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/api": "http://localhost:__SERVER_PORT__",
      // A page whose own scripts have run posts its forms for real. The server
      // answers with the EJS page: "cors" means it isn't asked for the built app
      "^/": {
        target: "http://localhost:__SERVER_PORT__",
        headers: { "Sec-Fetch-Mode": "cors" },
        bypass: (req) =>
          req.method === "GET" || req.method === "HEAD" ? req.url : undefined,
      },
    },
  },
});
