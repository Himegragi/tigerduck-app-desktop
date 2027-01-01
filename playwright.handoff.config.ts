import { defineConfig } from "@playwright/test";
import { resolve } from "node:path";
import desktop from "./playwright.config";

const suites = process.env.TIGERDUCK_HANDOFF_SUITES;
if (!suites) throw new Error("Start this configuration with npm run test:handoff.");

export default defineConfig(desktop, {
  // Apply exact paths during discovery in both projects, including the drag teardown.
  testMatch: suites.split("\n").map(suite => {
    const escaped = resolve(__dirname, suite).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp("^" + escaped + "$");
  }),
});
