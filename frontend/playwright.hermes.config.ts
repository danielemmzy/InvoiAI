import { defineConfig, devices } from "@playwright/test";

// Hermes-only regression lane. Kept separate from playwright.config.ts so the
// intake/capture/history specs can run on their own port without disturbing
// another agent's dev server or the default 3100 evidence server.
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
    baseURL: "http://127.0.0.1:3234",
    ...devices["Desktop Chrome"],
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "npm run dev -- --hostname 127.0.0.1 --port 3234",
    url: "http://127.0.0.1:3234",
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
