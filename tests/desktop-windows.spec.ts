import type { ElectronApplication } from "@playwright/test";
import { version } from "../package.json";
import { skipStartupLogin } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";

test.use({ systemLanguages: ["zh-TW"] });

const bulletin = {
  id: 105,
  external_id: "131404",
  title: "【學務處】生活助學金",
  title_clean: "生活助學金申請",
  canonical_org: "student_affairs",
  content_tags: ["scholarship"],
  importance: "normal",
  summary: "助學金摘要",
  source_url: "https://bulletin.ntust.edu.tw/p/bulletin-105",
  posted_at: "2026-11-25T16:30:00Z",
  is_deleted: false,
  source: "ntust_general",
};

async function openAnotherDesktopWindow(desktop: ElectronApplication) {
  const opened = desktop.waitForEvent("window");
  await desktop.evaluate(() => {
    const open: unknown = Reflect.get(globalThis, "TIGERDUCK_TEST_OPEN_WINDOW");
    if (typeof open !== "function") throw new Error("The test build cannot open another desktop window");
    open();
  });
  const window = await opened;
  await window.waitForLoadState();
  return window;
}

test("第二個桌面版視窗可以呼叫與主視窗相同的介面並取得資料", async ({ desktop, page, backendHandler }) => {
  backendHandler.respond = (request, response) => {
    if (request.url?.split("?")[0] !== "/v4/bulletins") return response.writeHead(404).end();
    response.writeHead(200, { "Content-Type": "application/json" })
      .end(JSON.stringify({ items: [bulletin], next_cursor: null }));
  };
  await expect(page.getByRole("dialog", { name: "登入校務系統" })).toBeVisible();

  const second = await openAnotherDesktopWindow(desktop);
  expect(await second.evaluate(() => window.tigerDuck.getAppVersion())).toBe(version);
  const result = await second.evaluate(() => window.tigerDuck.listBulletins(null));
  expect(result.ok && result.data.items.map(({ title }) => title)).toEqual(["生活助學金申請"]);
});

test("在一個視窗改語言，所有開著的視窗都跟著更新", async ({ desktop, page }) => {
  await expect(page.getByRole("dialog", { name: "登入校務系統" })).toBeVisible();
  const second = await openAnotherDesktopWindow(desktop);
  await skipStartupLogin(second);
  await second.getByRole("button", { name: "設定", exact: true }).click();

  await second.getByRole("combobox", { name: "語言 (Language)" }).selectOption("en");
  await expect(second.getByRole("heading", { name: "Settings" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.getByRole("dialog", { name: "Sign in to school system" })).toBeVisible();
});
