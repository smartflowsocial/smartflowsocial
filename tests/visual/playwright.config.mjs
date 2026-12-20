import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: "qualification.spec.mjs",
  timeout: 45_000,
  workers: 2,
  reporter: "list",
  use: {
    baseURL: "http://localhost:3000",
    locale: "en-US",
    timezoneId: "UTC",
    reducedMotion: "reduce",
    serviceWorkers: "block",
  },
  projects: ["chromium", "firefox"].map((browserName) => ({
    name: browserName,
    use: { browserName },
  })),
});
