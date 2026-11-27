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
  const settings = await settingsWindowOpenedBy(desktop, async () => {
    await page.keyboard.press("Control+Comma");
    await page.keyboard.press("Control+Comma");
  });

  const tabs = settings.getByRole("tablist").getByRole("tab");
  await expect(tabs).toHaveText(["一般", "外觀", "側邊欄", "帳號", "TigerSync", "其他設定", "關於"]);
  await expect(settings.getByRole("tab", { name: "一般" })).toHaveAttribute("aria-selected", "true");
  await expect(settings).toHaveTitle("一般");

  const title = await minimizeSettings(desktop, settings);
  await page.keyboard.press("Control+Comma");
  await expect.poll(() => settingsMinimized(desktop, title)).toBe(false);
  expect(await windowCount(desktop)).toBe(2);
});

test("側邊欄的「設定」打開同一個設定視窗，不會開第二個", async ({ desktop, page }) => {
  await skipStartupLogin(page);
  const sidebarSettings = page.getByRole("navigation", { name: "TigerDuck" }).getByRole("button", { name: "設定" });
  const settings = await settingsWindowOpenedBy(desktop, () => sidebarSettings.click());
  await expect(settings.getByRole("tab", { name: "一般" })).toHaveAttribute("aria-selected", "true");

  const title = await minimizeSettings(desktop, settings);
  await sidebarSettings.click();
  await expect.poll(() => settingsMinimized(desktop, title)).toBe(false);
  await page.keyboard.press("Control+Comma");
  await sidebarSettings.click();
  await expect(settings.getByRole("tab", { name: "一般" })).toBeVisible();
  expect(await windowCount(desktop)).toBe(2);
});

test("在設定視窗改語言，主視窗與設定視窗的文字一起更新", async ({ desktop, page }) => {
  await skipStartupLogin(page);
  const settings = await settingsWindowOpenedBy(desktop, () => page.keyboard.press("Control+Comma"));
  const interfaceSection = settings.getByRole("region", { name: "介面" });
  await interfaceSection.getByRole("combobox", { name: "語言 (Language)" }).selectOption("en");

  await expect(settings.getByRole("tab", { name: "General" })).toHaveAttribute("aria-selected", "true");
  await expect(settings.getByRole("region", { name: "Interface" }).getByRole("combobox", { name: "Language" }))
    .toHaveValue("en");
  await expect(settings).toHaveTitle("General");
  await expect(settings.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.getByRole("navigation", { name: "TigerDuck" }).getByRole("button", { name: "Settings" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
});

test("關閉主視窗時 App 結束，設定視窗一併關閉", async ({ desktop, page }) => {
  await skipStartupLogin(page);
  await settingsWindowOpenedBy(desktop, () => page.keyboard.press("Control+Comma"));
  const child = desktop.process();
  const closed = desktop.waitForEvent("close");

  await page.close();
  await closed;
  expect(child.exitCode).toBe(0);
});

test("只關閉設定視窗時主視窗留著，之後還能再打開設定", async ({ desktop, page }) => {
  await skipStartupLogin(page);
  const settings = await settingsWindowOpenedBy(desktop, () => page.keyboard.press("Control+Comma"));
  await settings.close();
  await expect.poll(() => windowCount(desktop)).toBe(1);

  const reopened = await settingsWindowOpenedBy(desktop, () => page.keyboard.press("Control+Comma"));
  await expect(reopened.getByRole("tab", { name: "一般" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("navigation", { name: "TigerDuck" })).toBeVisible();
});

test("切換設定分頁時視窗標題跟著分頁名稱，方向鍵也能切換", async ({ desktop, page }) => {
  await skipStartupLogin(page);
  const settings = await settingsWindowOpenedBy(desktop, () => page.keyboard.press("Control+Comma"));
  const panel = settings.getByRole("tabpanel");
  await expect(panel.getByRole("region", { name: "介面" })).toBeVisible();

  await settings.getByRole("tab", { name: "外觀" }).click();
  await expect(settings.getByRole("tab", { name: "外觀" })).toHaveAttribute("aria-selected", "true");
  await expect(settings).toHaveTitle("外觀");
  await expect(panel).toHaveAccessibleName("外觀");
  await expect(panel.getByRole("region", { name: "介面" })).toHaveCount(0);

  await settings.keyboard.press("ArrowLeft");
  await expect(settings.getByRole("tab", { name: "一般" })).toBeFocused();
  await expect(settings).toHaveTitle("一般");
  await settings.keyboard.press("ArrowLeft");
  await expect(settings.getByRole("tab", { name: "關於" })).toHaveAttribute("aria-selected", "true");
});
