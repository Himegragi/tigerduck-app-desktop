import type { ElectronApplication, Page } from "@playwright/test";
import { skipStartupLogin } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";

test.use({ systemLanguages: ["zh-TW"] });

async function openOtherSettings(desktop: ElectronApplication, page: Page) {
  const opened = desktop.waitForEvent("window");
  await page.keyboard.press("Control+Comma");
  const settings = await opened;
  await settings.waitForLoadState();
  await settings.getByRole("tab", { name: "其他設定" }).click();
  return settings;
}

test("「其他設定」顯示目前使用的後端位址", async ({ desktop, page, backendOrigin }) => {
  await skipStartupLogin(page);
  const settings = await openOtherSettings(desktop, page);

  await expect(settings.getByRole("region", { name: "目前端點" })).toContainText(`${backendOrigin}/v4`);
});
