import type { ElectronApplication, Page } from "@playwright/test";
import { skipStartupLogin } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";

test.use({ systemLanguages: ["zh-TW"] });

async function settingsWindowOpenedBy(desktop: ElectronApplication, action: () => Promise<void>) {
  const opened = desktop.waitForEvent("window");
  await action();
  const settings = await opened;
  await settings.waitForLoadState();
  return settings;
}

function windowCount(desktop: ElectronApplication) {
  return desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
}

/** Minimizes the settings window, so a trigger that brings it back to the front is observable. */
async function minimizeSettings(desktop: ElectronApplication, settings: Page) {
  const title = await settings.title();
  await desktop.evaluate(({ BrowserWindow }, title) => {
    BrowserWindow.getAllWindows().find((window) => window.getTitle() === title)?.minimize();
  }, title);
  await expect.poll(() => settingsMinimized(desktop, title)).toBe(true);
  return title;
}

function settingsMinimized(desktop: ElectronApplication, title: string) {
  return desktop.evaluate(({ BrowserWindow }, title) =>
    BrowserWindow.getAllWindows().find((window) => window.getTitle() === title)?.isMinimized(), title);
}

test("按 Ctrl+, 打開有七個分頁的設定視窗，再按一次只會帶回同一個視窗", async ({ desktop, page }) => {
  await skipStartupLogin(page);
  const settings = await settingsWindowOpenedBy(desktop, () => page.keyboard.press("Control+Comma"));

  const tabs = settings.getByRole("tablist").getByRole("tab");
  await expect(tabs).toHaveText(["一般", "外觀", "側邊欄", "帳號", "TigerSync", "其他設定", "關於"]);
  await expect(settings.getByRole("tab", { name: "一般" })).toHaveAttribute("aria-selected", "true");
  await expect(settings).toHaveTitle("一般");

  const title = await minimizeSettings(desktop, settings);
  await page.keyboard.press("Control+Comma");
  await expect.poll(() => settingsMinimized(desktop, title)).toBe(false);
  expect(await windowCount(desktop)).toBe(2);
});
