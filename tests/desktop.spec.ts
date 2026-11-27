import { expect, test } from "./fixtures/network";
import { openFromMore } from "./fixtures/navigation";
import { loginScreen, skipStartupLogin } from "./fixtures/sign-in";

test.use({ systemLanguages: ["zh-TW"] });

test("側邊欄的頁面可以互相切換", async ({ page }) => {
  await skipStartupLogin(page);
  const sidebar = page.getByRole("navigation", { name: "TigerDuck" });
  await expect(page.getByRole("heading", { name: "公告" })).toBeVisible();

  for (const name of ["首頁", "行事曆", "公告", "設定", "課表"]) {
    const item = sidebar.getByRole("button", { name });
    await item.click();
    await expect(item).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("heading", { name })).toBeVisible();
  }
});

test("匿名裝置在課表、作業與行事曆看到登入說明", async ({ page }) => {
  await skipStartupLogin(page);
  const sidebar = page.getByRole("navigation", { name: "TigerDuck" });
  const explanation = page.getByRole("heading", { name: "尚未登入" });
  const login = await loginScreen(page);
  const features = [
    ["課表", "尚未登入，無法查看課表"],
    ["作業", "請登入以查看作業。"],
    ["行事曆", "請先登入以使用這項功能"],
  ];

  for (const [name, message] of features) {
    if (name === "作業") await openFromMore(page, name);
    else await sidebar.getByRole("button", { name }).click();
    await expect(explanation).toBeVisible();
    await expect(page.getByText(message, { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "登入", exact: true }).click();
    await expect(login).toBeVisible();
    await expect(login.getByRole("button", { name: "暫時跳過" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(login).toHaveCount(0);
  }

  await sidebar.getByRole("button", { name: "公告" }).click();
  await expect(explanation).toHaveCount(0);
});

test("外觀隨系統淺色與深色變更", async ({ desktop, page }) => {
  expect(await desktop.evaluate(({ nativeTheme }) => nativeTheme.themeSource)).toBe("system");
  await page.emulateMedia({ colorScheme: null });
  const appearance = page.locator("html");

  await desktop.evaluate(({ nativeTheme }) => {
    nativeTheme.themeSource = "light";
  });
  await expect.poll(() => page.evaluate(() => matchMedia("(prefers-color-scheme: light)").matches))
    .toBe(true);
  const lightBackground = await appearance.evaluate((root) => getComputedStyle(root).backgroundColor);

  await desktop.evaluate(({ nativeTheme }) => {
    nativeTheme.themeSource = "dark";
  });
  await expect(appearance).not.toHaveCSS("background-color", lightBackground);

  await desktop.evaluate(({ nativeTheme }) => {
    nativeTheme.themeSource = "light";
  });
  await expect(appearance).toHaveCSS("background-color", lightBackground);
});

test("關閉最後一個視窗即結束程序", async ({ desktop, page }) => {
  await expect(await loginScreen(page)).toBeVisible();
  const child = desktop.process();
  const closed = desktop.waitForEvent("close");
  await page.close();
  await closed;
  expect(child.exitCode).toBe(0);
});
