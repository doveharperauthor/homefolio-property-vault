import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
    // UI tests render the full app and run 75 files in parallel on a small
    // VM; the 5s default flakes under load (a 5.2s chapter-controls test
    // failed a full run with nothing wrong). Files with heavier panels keep
    // their own higher vi.setConfig values; this is the floor, not a pass.
    testTimeout: 15_000,
  },
  resolve: {
    alias: { "@": path.resolve(__dirname, "./src") },
  },
});
