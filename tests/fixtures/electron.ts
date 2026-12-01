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

function desktopOutputPath(testInfo: TestInfo, ...segments: string[]) {
  // A 205-character Windows profile puts legacy attachment staging over MAX_PATH.
  const padding = process.platform === "win32" ? 205 - testInfo.outputPath("user-data").length - 1 : 0;
  return padding > 0
    ? testInfo.outputPath("p".repeat(padding), ...segments)
    : testInfo.outputPath(...segments);
}

export function desktopProfilePath(testInfo: TestInfo, ...segments: string[]) {
  return desktopOutputPath(testInfo, "user-data", ...segments);
}

export async function withDesktop(
  use: (desktop: ElectronApplication) => Promise<void>,
  testInfo: TestInfo,
  {
    profileName = "user-data", launchArgs = [], systemLanguages = null, testEndpoints, testKeystore, testCertificateAuthority, testPinKey,
    recordContentProtection = false, build = testEndpoints ? "test" : "production", scoreParserAsset,
  }: {
    recordContentProtection?: boolean;
    profileName?: string;
    launchArgs?: string[];
    systemLanguages?: string[] | null;
    testEndpoints?: { backend: string; school: string };
    testKeystore?: "available" | "unavailable";
    /** PEM certificate authority a test build trusts for HTTPS fake servers. */
    testCertificateAuthority?: string;
    /** Base64 Ed25519 public key a test build accepts as a signer of the TLS pin document. */
    testPinKey?: string;
    build?: "production" | "test";
    scoreParserAsset?: string;
  } = {},
) {
  const profile = desktopOutputPath(testInfo, profileName);
  const temp = desktopOutputPath(testInfo, "temp");
  await Promise.all([mkdir(profile, { recursive: true }), mkdir(temp, { recursive: true })]);
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined && name.toUpperCase() !== "ELECTRON_RUN_AS_NODE") {
      env[name] = value;
    }
  }
  // Xvfb sets DISPLAY but inherits WSLg's Wayland socket, where Electron can stop emitting frames.
  if (process.platform === "linux" && env.DISPLAY) delete env.WAYLAND_DISPLAY;
  if (testKeystore) env.TIGERDUCK_TEST_KEYSTORE = testKeystore;
  if (testCertificateAuthority) env.TIGERDUCK_TEST_TLS_AUTHORITY = testCertificateAuthority;
  if (testPinKey) env.TIGERDUCK_TEST_TLS_PIN_KEY = testPinKey;
  const project = resolve(__dirname, "../..", build === "test" ? "dist-test" : ".");
  const launcher = testInfo.outputPath("launcher");
  await mkdir(launcher, { recursive: true });
  const entry = resolve(project, build === "test" ? "main/index.cjs" : main);
  await Promise.all([
    writeFile(resolve(launcher, "package.json"), JSON.stringify({ name, productName, version, main: "index.cjs" })),
    writeFile(resolve(launcher, "index.cjs"), [
      `require("electron").app.setPath("temp", ${JSON.stringify(temp)});`,
      scoreParserAsset && `{
        const fs = require("node:fs/promises");
        const readFile = fs.readFile;
        fs.readFile = (path, ...args) => readFile(
          path === ${JSON.stringify(resolve(project, "main/score-grades.wasm.gz"))}
            ? ${JSON.stringify(scoreParserAsset)}
            : path, ...args
        );
      }`,
      recordContentProtection && `require("electron").app.on("browser-window-created", (_, window) => {
        const setContentProtection = window.setContentProtection;
        window.contentProtectionRequests = [];
        window.setContentProtection = function (enabled) {
          this.contentProtectionRequests.push(enabled);
          return setContentProtection.call(this, enabled);
        };
      });`,
      systemLanguages &&
        `require("electron").app.getPreferredSystemLanguages = () => ${JSON.stringify(systemLanguages)};`,
      // Launch production builds with their real endpoint selection, but block live traffic.
      `const fetchNetwork = globalThis.fetch;
      globalThis.fetch = (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input);
        if (url.hostname === "127.0.0.1") return fetchNetwork(input, init);
        return Promise.reject(new Error("External HTTP is disabled in ordinary tests"));
      };`,
      `require(${JSON.stringify(entry)});`,
    ].filter(Boolean).join("\n")),
  ]);
  const desktop = await _electron.launch({
    args: [launcher, `--user-data-dir=${profile}`, ...launchArgs],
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

export { skipStartupLogin } from "./sign-in";

export { expect } from "@playwright/test";
