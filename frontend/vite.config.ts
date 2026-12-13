import { fileURLToPath, URL } from "node:url";

import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8756",
        changeOrigin: false,
      },
    },
  },
  preview: {
    port: 4173,
  },
  test: {
    environment: "jsdom",
    globals: true,
    css: true,
    setupFiles: "./src/test/setup.ts",
    include: ["src/**/*.test.{ts,tsx}"],
    // Run in one worker: jsdom + React Flow is memory hungry on constrained machines.
    pool: "forks",
    poolOptions: { forks: { singleFork: true } },
    fileParallelism: false,
  },
  build: {
    rollupOptions: {
      output: {
        // Keep the app shell smaller than React Flow + syntax + graph utilities;
        // chunks can load in parallel without changing app behavior.
        manualChunks: {
          react: ["react", "react-dom"],
          flow: ["@xyflow/react", "dagre"],
          syntax: ["highlight.js"],
        },
      },
    },
  },
});
