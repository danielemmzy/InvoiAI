import { defineConfig, devices } from "@playwright/test";

// PW_BASE_URL points the suite at an already-running server (used for the
// production-build verification, which has no dev overlay).
const baseURL = process.env.PW_BASE_URL ?? "http://127.0.0.1:3100";
const useExistingServer = Boolean(process.env.PW_BASE_URL);

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "off",
    ...devices["Desktop Chrome"],
  },
  webServer: useExistingServer
    ? undefined
    : {
        command: "npm run dev -- --hostname 127.0.0.1 --port 3100",
        url: baseURL,
        reuseExistingServer: false,
        timeout: 120_000,
      },
});
