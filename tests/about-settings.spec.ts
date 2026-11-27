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

/** Replaces the browser, so a link's URL is recorded instead of opened. */
async function recordOpenedUrls(desktop: ElectronApplication) {
  await desktop.evaluate(({ shell }) => {
    const opened: string[] = [];
    Reflect.set(shell, "testOpenedUrls", opened);
    shell.openExternal = async (url) => { opened.push(url); };
  });
  return () => desktop.evaluate(({ shell }) => Reflect.get(shell, "testOpenedUrls") as string[]);
}

test("關於分頁的 TigerDuck 連結在瀏覽器開啟 Mac 版的同一個網址", async ({ desktop, page }) => {
  const settings = await openAboutTab(desktop, page);
  const openedUrls = await recordOpenedUrls(desktop);
  const panel = settings.getByRole("tabpanel", { name: "關於" });

  const links = [
    ["官網", "https://tigerduck.app"],
    ["回饋/問題回報", "https://github.com/tigerduck-app/tigerduck-app/issues"],
    ["隱私權政策", "https://tigerduck.app/privacy-policy"],
    ["刪除帳號", "https://tigerduck.app/delete-account"],
  ];
  for (const [name, url] of links) {
    await panel.getByRole("button", { name, exact: true }).click();
    await expect.poll(openedUrls).toContain(url);
  }
  expect(await openedUrls()).toEqual(links.map(([, url]) => url));
});

test("關於分頁顯示 App 名稱、說明與這個版本的版本號", async ({ desktop, page }) => {
  const settings = await openAboutTab(desktop, page);
  const panel = settings.getByRole("tabpanel", { name: "關於" });

  await expect(panel.getByRole("heading", { name: "TigerDuck", exact: true })).toBeVisible();
  await expect(panel.getByText(`版本 ${version}`, { exact: true })).toBeVisible();
  await expect(panel.getByText("國立臺灣科技大學──社群打造的校園應用", { exact: true })).toBeVisible();
  await expect(panel.getByText("© TigerDuck 貢獻者。本應用未與台科大有任何關聯。", { exact: true })).toBeVisible();
});
