import { defineConfig } from "@playwright/test";

// On Windows, a window that appears while a mouse button is held down cancels the drag in every other
// window, even one in another process. Tests tagged @mouse-drag hold the button down, so they run one
// at a time once every other test has closed its windows. A run filtered to other tests still runs
// them at the end; add --no-deps to skip them.
const mouseDrag = /@mouse-drag/;

export default defineConfig({
  testDir: "./tests",
  testIgnore: "**/contracts/**",
  fullyParallel: true,
  // Closing any Electron app can take over 30 seconds on Windows while other programs keep the CPU full,
  // and that time counts towards the test. What a test checks keeps Playwright's own, shorter limit.
  timeout: 90_000,
  globalSetup: "./tests/global-setup.ts",
  projects: [
    { name: "desktop", grepInvert: mouseDrag, teardown: "mouse drags" },
    { name: "mouse drags", grep: mouseDrag, workers: 1 },
  ],
});
