import type { ElectronApplication, Page } from "@playwright/test";
import { version } from "../package.json";
import { skipStartupLogin } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";

test.use({ systemLanguages: ["zh-TW"] });

async function openAboutTab(desktop: ElectronApplication, page: Page) {
  await skipStartupLogin(page);
  const opened = desktop.waitForEvent("window");
  await page.keyboard.press("Control+Comma");
  const settings = await opened;
  await settings.waitForLoadState();
  await settings.getByRole("tab", { name: "關於" }).click();
  return settings;
}

test("關於分頁顯示 App 名稱、說明與這個版本的版本號", async ({ desktop, page }) => {
  const settings = await openAboutTab(desktop, page);
  const panel = settings.getByRole("tabpanel", { name: "關於" });

  await expect(panel.getByRole("heading", { name: "TigerDuck", exact: true })).toBeVisible();
  await expect(panel.getByText(`版本 ${version}`, { exact: true })).toBeVisible();
  await expect(panel.getByText("國立臺灣科技大學──社群打造的校園應用", { exact: true })).toBeVisible();
  await expect(panel.getByText("© TigerDuck 貢獻者。本應用未與台科大有任何關聯。", { exact: true })).toBeVisible();
});
