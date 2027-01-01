import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/contracts",
  outputDir: "./test-results/contracts",
  timeout: 60_000,
});
