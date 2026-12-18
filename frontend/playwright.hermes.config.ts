import { defineConfig, devices } from "@playwright/test";

// Isolated from the other agents' dev servers and build output.
export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: process.env.HERMES_REGRESSION ? "**/*.spec.ts" : "hermes-*.spec.ts",
  workers: 1,
  fullyParallel: false,
  timeout: 45_000,
  retries: 0,
  reporter: "list",
  outputDir: "./test-results/hermes",
  use: {
    baseURL: "http://127.0.0.1:3231",
    ...devices["Desktop Chrome"],
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "npm run dev -- --hostname 127.0.0.1 --port 3231",
    url: "http://127.0.0.1:3231",
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
