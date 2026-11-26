import { _electron, test as base, type ElectronApplication, type Page, type TestInfo } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { main, name, productName, version } from "../../package.json";

export const test = base.extend<{
  desktop: ElectronApplication;
  page: Page;
  systemLanguages: string[] | null;
}>({
  systemLanguages: [null, { option: true }],
  desktop: async ({ systemLanguages }, use, testInfo) => {
    await withDesktop(use, testInfo, { systemLanguages });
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
  {
    systemLanguages = null, testEndpoints, build = testEndpoints ? "test" : "production", testKeystoreUnavailable,
  }: {
    systemLanguages?: string[] | null;
    testEndpoints?: { backend: string; school: string };
    build?: "production" | "test";
    testKeystoreUnavailable?: boolean;
  } = {},
) {
  const profile = testInfo.outputPath("user-data");
  await mkdir(profile, { recursive: true });
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined && name.toUpperCase() !== "ELECTRON_RUN_AS_NODE") {
      env[name] = value;
    }
  }
  if (testKeystoreUnavailable) env.TIGERDUCK_TEST_KEYSTORE = "unavailable";
  const project = resolve(__dirname, "../..", build === "test" ? "dist-test" : ".");
  let launcher = project;
  if (systemLanguages) {
    // Supply the OS language list before the built main entry point starts.
    launcher = testInfo.outputPath("launcher");
    await mkdir(launcher, { recursive: true });
    const entry = resolve(project, build === "test" ? "main/index.cjs" : main);
    await Promise.all([
      writeFile(resolve(launcher, "package.json"), JSON.stringify({
        name, productName, version, main: "index.cjs",
      })),
      writeFile(resolve(launcher, "index.cjs"),
        `require("electron").app.getPreferredSystemLanguages = () => ${JSON.stringify(systemLanguages)};\n` +
        `require(${JSON.stringify(entry)});\n`),
    ]);
  }
  const desktop = await _electron.launch({
    args: [launcher, `--user-data-dir=${profile}`],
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

export async function skipStartupLogin(page: Page, label = "先跳過") {
  await page.getByRole("dialog").getByRole("button", { name: label, exact: true }).click();
}

export { expect } from "@playwright/test";
