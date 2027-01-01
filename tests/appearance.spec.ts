import type { ElectronApplication, Page } from "@playwright/test";
import { expect, skipStartupLogin, test, withDesktop } from "./fixtures/electron";

test.use({ systemLanguages: ["zh-TW"] });

// The window background (`--surface` in styles.css) in each appearance.
const lightBackground = "rgb(255, 255, 255)";
const darkBackground = "rgb(27, 32, 40)";

/** Playwright pins pages to a light appearance; this lets a window show the app's own. */
async function showAppAppearance(window: Page) {
  await window.emulateMedia({ colorScheme: null });
  return window;
}

async function firstWindow(desktop: ElectronApplication) {
  const page = await desktop.firstWindow();
  await page.waitForLoadState();
  return showAppAppearance(page);
}

async function openAppearanceSettings(desktop: ElectronApplication, page: Page) {
  const opened = desktop.waitForEvent("window");
  await page.keyboard.press("Control+Comma");
  const settings = await showAppAppearance(await opened);
  await settings.waitForLoadState();
  await settings.getByRole("tab", { name: "外觀" }).click();
  return settings;
}

function colorTheme(settings: Page) {
  return settings.getByRole("combobox", { name: "顏色主題" });
}

async function expectBackground(windows: Page[], background: string) {
  for (const window of windows) await expect(window.locator("html")).toHaveCSS("background-color", background);
}

test("顏色主題預設跟隨系統，選項依 Mac 版順序", async ({ desktop, page }) => {
  await skipStartupLogin(page);
  const settings = await openAppearanceSettings(desktop, page);

  await expect(colorTheme(settings)).toHaveValue("system");
  await expect(colorTheme(settings).getByRole("option")).toHaveText(["跟隨系統", "亮色模式", "暗色模式"]);
});

test("選暗色或亮色模式，主視窗與設定視窗一起套用，重開 App 後保留", async ({ systemLanguages }, testInfo) => {
  for (const [option, background] of [["暗色模式", darkBackground], ["亮色模式", lightBackground]]) {
    await withDesktop(async (desktop) => {
      const page = await firstWindow(desktop);
      await skipStartupLogin(page);
      const settings = await openAppearanceSettings(desktop, page);
      await colorTheme(settings).selectOption({ label: option });
      await expectBackground([page, settings], background);
    }, testInfo, { systemLanguages });

    await withDesktop(async (desktop) => {
      const page = await firstWindow(desktop);
      await expectBackground([page], background);
      await skipStartupLogin(page);
      const settings = await openAppearanceSettings(desktop, page);
      await expect(colorTheme(settings).locator("option:checked")).toHaveText(option);
      await expectBackground([settings], background);
    }, testInfo, { systemLanguages });
  }
});

test("改回跟隨系統後，兩個視窗回到系統外觀並隨系統變更", async ({ desktop }) => {
  const page = await firstWindow(desktop);
  await skipStartupLogin(page);
  const systemIsDark = await page.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches);
  const [systemBackground, otherOption, otherBackground] = systemIsDark
    ? [darkBackground, "亮色模式", lightBackground]
    : [lightBackground, "暗色模式", darkBackground];
  const settings = await openAppearanceSettings(desktop, page);

  await colorTheme(settings).selectOption({ label: otherOption });
  await expectBackground([page, settings], otherBackground);
  await colorTheme(settings).selectOption({ label: "跟隨系統" });
  await expectBackground([page, settings], systemBackground);

  // The operating system's appearance cannot change during a test. Electron follows it while
  // `themeSource` is "system"; the test stands in for the system by switching the source it reads.
  expect(await desktop.evaluate(({ nativeTheme }) => nativeTheme.themeSource)).toBe("system");
  await desktop.evaluate(({ nativeTheme }, dark) => {
    nativeTheme.themeSource = dark ? "light" : "dark";
  }, systemIsDark);
  await expectBackground([page, settings], otherBackground);
});
