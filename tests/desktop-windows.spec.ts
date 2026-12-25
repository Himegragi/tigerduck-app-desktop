import type { ElectronApplication, Page } from "@playwright/test";
import { resolve } from "node:path";
import { version } from "../package.json";
import { loginScreen, signInToSchool, skipStartupLogin } from "./fixtures/sign-in";
import { expect, test } from "./fixtures/bulletins";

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

const preload = resolve(__dirname, "../dist-test/preload/index.cjs");

/** Opens a window the desktop app did not open, with the desktop preload script attached. */
async function openForeignWindow(desktop: ElectronApplication, url: string, partition?: string) {
  const opened = desktop.waitForEvent("window");
  await desktop.evaluate(({ BrowserWindow, session }, { url, preload, partition }) => {
    const window = new BrowserWindow({
      webPreferences: {
        preload,
        session: partition ? session.fromPartition(partition) : undefined,
        contextIsolation: true,
        sandbox: true,
      },
    });
    void window.loadURL(url);
  }, { url, preload, partition });
  const window = await opened;
  await window.waitForLoadState();
  return window;
}

function callDesktopApi(target: Page) {
  return target.evaluate(() => window.tigerDuck.getAppVersion().then(() => "allowed", String));
}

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

test("第二個桌面版視窗可以呼叫與主視窗相同的介面並取得資料", async ({ desktop, page, bulletinHandler }) => {
  bulletinHandler.respond = (request, response) => {
    if (request.url?.split("?")[0] !== "/v4/bulletins") return response.writeHead(404).end();
    response.writeHead(200, { "Content-Type": "application/json" })
      .end(JSON.stringify({ items: [bulletin], next_cursor: null }));
  };
  await expect(await loginScreen(page)).toBeVisible();

  const second = await openAnotherDesktopWindow(desktop);
  expect(await second.evaluate(() => window.tigerDuck.getAppVersion())).toBe(version);
  expect((await second.evaluate(() => window.tigerDuck.listBulletins(null))).ok).toBe(false);
  await expect(await signInToSchool(page)).toHaveCount(0);
  const result = await second.evaluate(() => window.tigerDuck.listBulletins(null));
  expect(result.ok && result.data.items.map(({ title }) => title)).toEqual(["生活助學金申請"]);
});

test("在一個視窗改語言，所有開著的視窗都跟著更新", async ({ desktop, page }) => {
  await expect(await loginScreen(page)).toBeVisible();
  const second = await openAnotherDesktopWindow(desktop);
  await skipStartupLogin(second);
  const opened = desktop.waitForEvent("window");
  await second.keyboard.press("Control+Comma");
  const settings = await opened;

  await settings.getByRole("combobox", { name: "語言 (Language)" }).selectOption("en");
  await expect(settings.getByRole("tab", { name: "General" })).toBeVisible();
  await expect(second.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.getByRole("main", { name: "Sign in with your NTUST SSO account" })).toBeVisible();
});

test("外部網址的頁面即使載入桌面版的 preload 也無法呼叫介面", async ({ desktop, page, backendHandler, backendOrigin }) => {
  backendHandler.respond = (_request, response) => {
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end("<!doctype html><title>外部頁面</title>");
  };
  await expect(await loginScreen(page)).toBeVisible();

  const external = await openForeignWindow(desktop, `${backendOrigin}/`);
  await expect(external).toHaveTitle("外部頁面");
  expect(await callDesktopApi(external)).toContain("Invalid desktop request sender");
  expect(await callDesktopApi(page)).toBe("allowed");
});

test("不是桌面版開的視窗即使載入桌面版畫面也無法呼叫介面", async ({ desktop, page }) => {
  await expect(await loginScreen(page)).toBeVisible();
  const url = page.url();

  const foreign = await openForeignWindow(desktop, url, "tigerduck-renderer");
  expect(foreign.url()).toBe(url);
  expect(await callDesktopApi(foreign)).toContain("Invalid desktop request sender");
});
