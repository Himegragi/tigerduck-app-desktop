import type { ElectronApplication, Page } from "@playwright/test";
import { version } from "../package.json";
import { skipStartupLogin } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";

test.use({ systemLanguages: ["zh-TW"] });

async function openAboutTab(desktop: ElectronApplication, page: Page, tab = "關於") {
  await skipStartupLogin(page);
  const opened = desktop.waitForEvent("window");
  await page.keyboard.press("Control+Comma");
  const settings = await opened;
  await settings.waitForLoadState();
  await settings.getByRole("tab", { name: tab, exact: true }).click();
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

test("關於分頁的問題回報開啟桌面版 Issues，其他連結開啟官方網頁", async ({ desktop, page }) => {
  const settings = await openAboutTab(desktop, page);
  const openedUrls = await recordOpenedUrls(desktop);
  const panel = settings.getByRole("tabpanel", { name: "關於" });

  const links = [
    ["檢查各伺服器上線狀況", "https://status.tigerduck.app/"],
    ["官網", "https://tigerduck.app"],
    ["回饋/問題回報", "https://github.com/Himegragi/tigerduck-app-desktop/issues"],
    ["隱私權政策", "https://tigerduck.app/privacy-policy"],
    ["刪除帳號", "https://tigerduck.app/delete-account"],
  ];
  for (const [name, url] of links) {
    await panel.getByRole("button", { name, exact: true }).click();
    await expect.poll(openedUrls).toContain(url);
  }
  expect(await openedUrls()).toEqual(links.map(([, url]) => url));
});

test("原始碼清單預設收起，展開後標出目前的桌面版並開啟各專案的網址", async ({ desktop, page }) => {
  const settings = await openAboutTab(desktop, page);
  const openedUrls = await recordOpenedUrls(desktop);
  const panel = settings.getByRole("tabpanel", { name: "關於" });
  const sourceCode = panel.getByRole("button", { name: "查看原始碼", exact: true });
  const repositories = panel.getByRole("list", { name: "查看原始碼" }).getByRole("button");

  await expect(sourceCode).toHaveAttribute("aria-expanded", "false");
  await expect(repositories).toHaveCount(0);
  await sourceCode.click();
  await expect(sourceCode).toHaveAttribute("aria-expanded", "true");

  const expected = [
    ["tigerduck-app", "組織", "https://github.com/tigerduck-app"],
    ["tigerduck-app-desktop", "目前 App", "https://github.com/Himegragi/tigerduck-app-desktop"],
    ["tigerduck-app", "Apple", "https://github.com/tigerduck-app/tigerduck-app"],
    ["tigerduck-app-android", "Android", "https://github.com/tigerduck-app/tigerduck-app-android"],
    ["app-translation", "介面翻譯", "https://github.com/tigerduck-app/app-translation"],
    ["name-abbr", "課程及教室名稱縮寫", "https://github.com/tigerduck-app/name-abbr"],
    ["tigerduck-web", "官方網頁", "https://github.com/tigerduck-app/tigerduck-web"],
  ];
  await expect(repositories).toHaveCount(expected.length);
  for (const [index, [slug, description, url]] of expected.entries()) {
    const repository = repositories.nth(index);
    await expect(repository).toHaveAccessibleName(`${slug} ${description}`);
    await repository.click();
    await expect.poll(openedUrls).toHaveLength(index + 1);
    expect((await openedUrls())[index]).toBe(url);
  }
  await expect(panel.getByText("目前 App", { exact: true })).toHaveCount(1);
});

test.describe("English", () => {
  test.use({ systemLanguages: ["en-US"] });

  test("About shows the version and opens desktop feedback and source", async ({ desktop, page }) => {
    const settings = await openAboutTab(desktop, page, "About");
    const panel = settings.getByRole("tabpanel", { name: "About" });
    const openedUrls = await recordOpenedUrls(desktop);
    await expect(panel.getByText(`Version ${version}`, { exact: true })).toBeVisible();
    await panel.getByRole("button", { name: "Feedback / Report issue", exact: true }).click();
    await expect.poll(openedUrls).toEqual(["https://github.com/Himegragi/tigerduck-app-desktop/issues"]);
    await panel.getByRole("button", { name: "View source code", exact: true }).click();
    await panel.getByRole("button", { name: "tigerduck-app-desktop Current app", exact: true }).click();
    await expect.poll(openedUrls).toEqual([
      "https://github.com/Himegragi/tigerduck-app-desktop/issues",
      "https://github.com/Himegragi/tigerduck-app-desktop",
    ]);
  });
});

test("關於分頁顯示 App 名稱、說明與這個版本的版本號", async ({ desktop, page }) => {
  const settings = await openAboutTab(desktop, page);
  const panel = settings.getByRole("tabpanel", { name: "關於" });

  await expect(panel.getByRole("heading", { name: "TigerDuck", exact: true })).toBeVisible();
  await expect(panel.getByText(`版本 ${version}`, { exact: true })).toBeVisible();
  await expect(panel.getByText("國立臺灣科技大學──社群打造的校園應用", { exact: true })).toBeVisible();
  await expect(panel.getByText("© TigerDuck 貢獻者。本應用未與台科大有任何關聯。", { exact: true })).toBeVisible();
});
