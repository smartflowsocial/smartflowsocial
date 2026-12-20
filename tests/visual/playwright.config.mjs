import { defineConfig } from "@playwright/test";

const origin = new URL(process.env["VISUAL_ORIGIN"] ?? "http://127.0.0.1:3000");
if (
  !["http:", "https:"].includes(origin.protocol) ||
  origin.hostname !== "127.0.0.1"
) {
  throw new Error("Browser qualification requires a loopback fixture server");
}

export default defineConfig({
  testDir: ".",
  testMatch: "qualification.pw.mjs",
  timeout: 45_000,
  workers: 2,
  reporter: "list",
  use: {
    baseURL: origin.origin,
    ignoreHTTPSErrors: origin.protocol === "https:",
    locale: "en-US",
    timezoneId: "UTC",
    reducedMotion: "reduce",
    serviceWorkers: "block",
  },
  projects: ["chromium", "firefox", "webkit"].map((browserName) => ({
    name: browserName,
    use: { browserName },
  })),
});
