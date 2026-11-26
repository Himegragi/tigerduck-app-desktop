import { _electron, test as base, type ElectronApplication, type Page } from "@playwright/test";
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
    const profile = testInfo.outputPath("user-data");
    await mkdir(profile, { recursive: true });
    const env: Record<string, string> = {};
    for (const [name, value] of Object.entries(process.env)) {
      if (value !== undefined && name.toUpperCase() !== "ELECTRON_RUN_AS_NODE") {
        env[name] = value;
      }
    }
    const project = resolve(__dirname, "../..");
    let launcher = project;
    if (systemLanguages) {
      // Supply the OS language list before the built main entry point starts.
      launcher = testInfo.outputPath("launcher");
      await mkdir(launcher, { recursive: true });
      await Promise.all([
        writeFile(resolve(launcher, "package.json"), JSON.stringify({
          name, productName, version, main: "index.cjs",
        })),
        writeFile(resolve(launcher, "index.cjs"),
          `require("electron").app.getPreferredSystemLanguages = () => ${JSON.stringify(systemLanguages)};\n` +
          `require(${JSON.stringify(resolve(project, main))});\n`),
      ]);
    }
    const desktop = await _electron.launch({
      args: [launcher, `--user-data-dir=${profile}`],
      chromiumSandbox: true,
      env,
    });
    const child = desktop.process();
    try {
      await use(desktop);
    } finally {
      if (child.exitCode === null && child.signalCode === null) {
        await desktop.close();
      }
    }
  },
  page: async ({ desktop }, use) => {
    const page = await desktop.firstWindow();
    await page.waitForLoadState();
    await use(page);
  },
});

export { expect } from "@playwright/test";
