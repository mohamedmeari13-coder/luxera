import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // Server-only modules refuse to load in the browser bundle; tests run them in Node.
      "server-only": fileURLToPath(
        new URL("./tests/support/empty.ts", import.meta.url),
      ),
    },
  },
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // Most test files start their own in-memory database. One worker per processor core (11 here)
    // ran out of memory when the dev server was also running, and workers crashed at random; four
    // pass every time and are about as fast.
    maxWorkers: 4,
  },
});
