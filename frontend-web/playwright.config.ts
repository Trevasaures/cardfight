import { defineConfig, devices } from "@playwright/test";

const origin = process.env.CARDFIGHT_BROWSER_TEST_ORIGIN;
if (!origin || !/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(origin)) {
  throw new Error("Start the isolated browser smoke runner with python -m tests.browser_smoke.");
}

export default defineConfig({
  testDir: "./tests/browser",
  timeout: 60_000,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  use: {
    baseURL: origin,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
});
