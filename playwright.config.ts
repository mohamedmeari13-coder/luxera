import { defineConfig, devices } from "@playwright/test";
import { E2E_URL } from "./e2e/support/server";

/*
 * Browser tests: real journeys through the built shop in Chrome (npm run test:e2e). They run against
 * their own copy of the shop and database (scripts/e2e-server.ts), never the developer's data, and
 * use the Chrome already installed, so Playwright downloads no browser.
 */
export default defineConfig({
  testDir: "e2e",
  // The journeys share one local database, which allows one writer at a time.
  workers: 1,
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: E2E_URL,
    channel: "chrome",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "desktop",
      use: { ...devices["Desktop Chrome"], channel: "chrome" },
      testIgnore: /\.phone\.spec\.ts$/,
    },
    {
      name: "phone",
      use: { ...devices["Pixel 7"], channel: "chrome" },
      testMatch: /\.phone\.spec\.ts$/,
    },
  ],
  webServer: {
    command: "npx tsx scripts/e2e-server.ts",
    url: `${E2E_URL}/api/health`,
    reuseExistingServer: false,
    timeout: 180_000,
    stdout: "pipe",
    stderr: "pipe",
    gracefulShutdown: { signal: "SIGTERM", timeout: 5_000 },
  },
});
