import { _electron, test as base, type ElectronApplication, type Page, type TestInfo } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";

export const test = base.extend<{ desktop: ElectronApplication; page: Page }>({
  // Playwright requires a destructured first parameter, even without fixture dependencies.
  // eslint-disable-next-line no-empty-pattern
  desktop: async ({}, use, testInfo) => {
    await withDesktop(use, testInfo);
  },
  page: async ({ desktop }, use) => {
    const page = await desktop.firstWindow();
    await page.waitForLoadState();
    await use(page);
  },
});

export async function withDesktop(
  use: (desktop: ElectronApplication) => Promise<void>,
  testInfo: TestInfo,
  options: {
    build?: "production" | "test";
    testEndpoints?: { backend: string; school: string };
  } = {},
) {
  const { build = "production", testEndpoints } = options;
  const profile = testInfo.outputPath("user-data");
  await mkdir(profile, { recursive: true });
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined && name.toUpperCase() !== "ELECTRON_RUN_AS_NODE") {
      env[name] = value;
    }
  }
  const desktop = await _electron.launch({
    args: [
      resolve(__dirname, "../..", build === "test" ? "dist-test" : "."),
      `--user-data-dir=${profile}`,
    ],
    chromiumSandbox: true,
    env: testEndpoints ? {
      ...env,
      TIGERDUCK_TEST_BACKEND_ORIGIN: testEndpoints.backend,
      TIGERDUCK_TEST_SCHOOL_ORIGIN: testEndpoints.school,
    } : env,
  });
  const child = desktop.process();
  try {
    await use(desktop);
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      await desktop.close();
    }
  }
}

export { expect } from "@playwright/test";
