import type { ElectronApplication, Page } from "@playwright/test";
import { skipStartupLogin, withDesktop } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";

test.use({ systemLanguages: ["zh-TW"] });

/** Playwright pins pages to a light appearance; this lets a window show the app's own. */
async function showAppAppearance(window: Page) {
  await window.emulateMedia({ colorScheme: null });
  return window;
}

async function openAppearanceSettings(desktop: ElectronApplication, page: Page) {
  const opened = desktop.waitForEvent("window");
  await page.keyboard.press("Control+Comma");
  const settings = await showAppAppearance(await opened);
  await settings.waitForLoadState();
  await settings.getByRole("tab", { name: "外觀" }).click();
  return settings;
}

/** Picks the app's colour theme, so the test does not depend on the system appearance. */
async function chooseColorTheme(settings: Page, theme: "亮色模式" | "暗色模式") {
  await settings.getByRole("combobox", { name: "顏色主題" }).selectOption({ label: theme });
}

function accentSection(settings: Page) {
  return settings.getByRole("region", { name: "主題色" });
}

/** The page the main window shows, highlighted in the sidebar with the accent. */
function selectedPage(page: Page) {
  return page.getByRole("navigation", { name: "TigerDuck" }).locator("[aria-current=page]");
}

test("主題色預設為藍色，預設色依 Mac 版順序排列，最後是自訂漸層", async ({ desktop, page }) => {
  await showAppAppearance(page);
  await skipStartupLogin(page);
  const settings = await openAppearanceSettings(desktop, page);
  await chooseColorTheme(settings, "亮色模式");

  const swatches = accentSection(settings).getByRole("button");
  await expect(swatches).toHaveCount(8);
  const names = await swatches.evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label")));
  expect(names).toEqual(["藍", "紫", "粉", "紅", "橘", "綠", "青", "自訂漸層"]);
  await expect(accentSection(settings).getByRole("button", { name: "藍" })).toHaveAttribute("aria-pressed", "true");
  await expect(accentSection(settings).getByRole("button", { name: "自訂漸層" })).toHaveAttribute("aria-pressed", "false");

  // Mac's default accent, #007AFF, already reads on the light window.
  await expect(selectedPage(page)).toHaveCSS("color", "rgb(0, 122, 255)");
  await expect(settings.getByRole("tab", { name: "外觀" })).toHaveCSS("color", "rgb(0, 122, 255)");
});

async function firstWindow(desktop: ElectronApplication) {
  const page = await desktop.firstWindow();
  await page.waitForLoadState();
  return showAppAppearance(page);
}

test("選預設色後主視窗與設定視窗一起換色，重開 App 後保留", async ({ systemLanguages }, testInfo) => {
  const purple = "rgb(175, 82, 222)";
  await withDesktop(async (desktop) => {
    const page = await firstWindow(desktop);
    await skipStartupLogin(page);
    const settings = await openAppearanceSettings(desktop, page);
    await chooseColorTheme(settings, "亮色模式");
    await accentSection(settings).getByRole("button", { name: "紫" }).click();

    await expect(accentSection(settings).getByRole("button", { name: "紫" })).toHaveAttribute("aria-pressed", "true");
    await expect(accentSection(settings).getByRole("button", { name: "藍" })).toHaveAttribute("aria-pressed", "false");
    await expect(selectedPage(page)).toHaveCSS("color", purple);
    await expect(settings.getByRole("tab", { name: "外觀" })).toHaveCSS("color", purple);
  }, testInfo, { systemLanguages });

  await withDesktop(async (desktop) => {
    const page = await firstWindow(desktop);
    // The first screen after a relaunch already shows the saved accent.
    await expect(page.getByRole("button", { name: "登入", exact: true })).toHaveCSS("color", purple);
    await skipStartupLogin(page);
    await expect(selectedPage(page)).toHaveCSS("color", purple);
    const settings = await openAppearanceSettings(desktop, page);
    await expect(accentSection(settings).getByRole("button", { name: "紫" })).toHaveAttribute("aria-pressed", "true");
    await expect(settings.getByRole("tab", { name: "外觀" })).toHaveCSS("color", purple);
  }, testInfo, { systemLanguages });
});
