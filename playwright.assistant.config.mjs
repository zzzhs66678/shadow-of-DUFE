import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: "campus-assistant.spec.ts",
  use: { channel: "chrome", viewport: { width: 1280, height: 900 }, timezoneId: "Asia/Shanghai" },
});
