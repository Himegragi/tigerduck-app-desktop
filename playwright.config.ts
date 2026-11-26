import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  testIgnore: "**/contracts/**",
  fullyParallel: true,
  globalSetup: "./tests/global-setup.ts",
});
