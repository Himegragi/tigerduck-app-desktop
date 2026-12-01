import type { ElectronApplication, Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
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
  return settings.getByRole("tabpanel", { name: "關於" });
}

async function openLicenses(desktop: ElectronApplication, page: Page) {
  const about = await openAboutTab(desktop, page);
  const opened = desktop.waitForEvent("window");
  await about.getByRole("button", { name: "開源授權", exact: true }).click();
  const licenses = await opened;
  await licenses.waitForLoadState();
  return { about, licenses };
}

function windowCount(desktop: ElectronApplication) {
  return desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
}

function licensesMinimized(desktop: ElectronApplication) {
  return desktop.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().find((window) => window.getTitle() === "開源授權")?.isMinimized());
}

async function installedVersion(name: string) {
  return (JSON.parse(await readFile(`node_modules/${name}/package.json`, "utf8")) as { version: string }).version;
}

test("關於分頁在「刪除帳號」之後有「開源授權」，按下打開授權清單視窗，再按只會帶回同一個視窗", async ({ desktop, page }) => {
  const { about, licenses } = await openLicenses(desktop, page);
  await expect(licenses).toHaveTitle("開源授權");
  await expect(about.getByRole("listitem").getByRole("button")).toHaveText([
    "檢查各伺服器上線狀況", "官網", "回饋/問題回報", "隱私權政策", "刪除帳號", "開源授權",
  ]);

  await desktop.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows().find((window) => window.getTitle() === "開源授權")?.minimize();
  });
  await expect.poll(() => licensesMinimized(desktop)).toBe(true);
  await about.getByRole("button", { name: "開源授權", exact: true }).click();
  await expect.poll(() => licensesMinimized(desktop)).toBe(false);
  expect(await windowCount(desktop)).toBe(3);
});

test("授權清單列出隨 App 附上的套件，包含間接依賴與 Electron，不含只在開發時用的工具", async ({ desktop, page }) => {
  const { licenses } = await openLicenses(desktop, page);
  const thirdParty = licenses.getByRole("list", { name: "第三方函式庫" });

  for (const name of [
    "react", "react-dom", "react-markdown", "remark-gfm", "micromark", "mdast-util-gfm", "lucide-react",
    "parse5", "tough-cookie", "tldts", "electron-updater", "builder-util-runtime", "semver", "Electron",
  ]) {
    await expect(thirdParty.getByRole("button", { name: new RegExp(`^${name} `) }).first(), name).toBeVisible();
  }
  for (const name of ["typescript", "esbuild", "eslint", "@playwright/test", "electron-builder"]) {
    await expect(thirdParty.getByRole("button", { name: new RegExp(`^${name} `) }), name).toHaveCount(0);
  }
  // TigerDuck's own published material sits above the third-party section, as on Mac.
  await expect(licenses.getByRole("list").first().getByRole("button", { name: /^app-translation / })).toBeVisible();
});

test("選一個套件顯示版本、授權、著作權聲明與授權全文，網站在瀏覽器開啟", async ({ desktop, page }) => {
  const { licenses } = await openLicenses(desktop, page);
  await desktop.evaluate(({ shell }) => {
    const opened: string[] = [];
    Reflect.set(shell, "testOpenedUrls", opened);
    shell.openExternal = async (url) => { opened.push(url); };
  });

  await licenses.getByRole("list", { name: "第三方函式庫" }).getByRole("button", { name: /^react-markdown / }).click();
  const detail = licenses.getByRole("article");
  await expect(detail.getByRole("heading", { name: "react-markdown", level: 2 })).toBeVisible();
  await expect(detail.getByText(`${await installedVersion("react-markdown")} · MIT`, { exact: true })).toBeVisible();
  await expect(detail.getByText("Copyright (c) Espen Hovlandsdal", { exact: true })).toBeVisible();
  await expect(detail.getByRole("heading", { name: "license", level: 3 })).toBeVisible();
  // Hard-wrapped licence lines read as one paragraph, as Mac's LicenseCatalog.reflow joins them.
  await expect(detail.getByText(/Permission is hereby granted, free of charge, to any person obtaining a copy of this software/))
    .toBeVisible();

  await detail.getByRole("button", { name: "網站", exact: true }).click();
  await expect.poll(() => desktop.evaluate(({ shell }) => Reflect.get(shell, "testOpenedUrls") as string[]))
    .toEqual(["https://github.com/remarkjs/react-markdown"]);
});

test("the licence catalog lists SwiftSoup and the linked WebAssembly runtimes", async ({ desktop, page }) => {
  const { licenses } = await openLicenses(desktop, page);
  const buttons = licenses.getByRole("list", { name: "第三方函式庫" }).getByRole("button");
  await expect.poll(() => buttons.allTextContents()).toEqual(expect.arrayContaining([
    expect.stringMatching(/^SwiftSoup 2\.14\.4/),
    expect.stringMatching(/^Swift 6\.4\.3/),
    expect.stringMatching(/^Swift Foundation/),
    expect.stringMatching(/^Swift Collections/),
    expect.stringMatching(/^ICU 76\.1/),
    expect.stringMatching(/^LLVM runtime libraries/),
    expect.stringMatching(/^WASI libc/),
  ]));
});
