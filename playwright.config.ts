import { defineConfig } from "@playwright/test";

// On Windows, a window that appears while a mouse button is held down cancels the drag in every other
// window, even one in another process. Tests tagged @mouse-drag hold the button down. Tests tagged
// @clipboard copy through the system clipboard, which every window on the desktop shares. Both run one
// at a time once every other test has closed its windows. A run filtered to other tests still runs
// them at the end; add --no-deps to skip them.
const oneAtATime = /@mouse-drag|@clipboard/;

export default defineConfig({
  testDir: "./tests",
  testIgnore: "**/contracts/**",
  fullyParallel: true,
  // Closing any Electron app can take over 30 seconds on Windows while other programs keep the CPU full,
  // and that time counts towards the test. Each `expect` keeps its own 5 seconds.
  timeout: 90_000,
  globalSetup: "./tests/global-setup.ts",
  projects: [
    { name: "desktop", grepInvert: oneAtATime, teardown: "one at a time" },
    { name: "one at a time", grep: oneAtATime, workers: 1 },
  ],
});
