// @ts-check
import { fileURLToPath, URL } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      // Use core's TypeScript source directly (like the tests do), so the
      // playground needs no build step and always runs the current core.
      "@ejs2react/core": fileURLToPath(
        new URL("../../packages/core/src/index.ts", import.meta.url),
      ),
    },
  },
  build: {
    // The TypeScript compiler (used to run the generated TSX) is large.
    chunkSizeWarningLimit: 12000,
  },
});
