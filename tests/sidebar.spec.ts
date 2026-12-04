import { expect, test } from "./fixtures/network";
import { skipStartupLogin } from "./fixtures/sign-in";

test.use({ systemLanguages: ["en-US"] });

test("the default sidebar pins Scores between Calendar and Announcements, with Settings at the bottom", async ({
  page,
}) => {
  await skipStartupLogin(page);
  const sidebar = page.getByRole("navigation", { name: "TigerDuck" });

  await expect(sidebar.getByRole("button")).toHaveText([
    "Home", "Class table", "Calendar", "Scores", "Announcements", "More", "Settings",
  ]);
  const settings = await sidebar.getByRole("button", { name: "Settings", exact: true }).boundingBox();
  const more = await sidebar.getByRole("button", { name: "More", exact: true }).boundingBox();
  const viewport = page.viewportSize() ?? await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  expect(settings!.y + settings!.height).toBeGreaterThan(viewport.height - 40);
  expect(settings!.y).toBeGreaterThan(more!.y + more!.height + 40);
});

test("More lists only the desktop features, grouped under the Mac categories, and opens one in place with a way back", async ({
  page,
}) => {
  await skipStartupLogin(page);
  const sidebar = page.getByRole("navigation", { name: "TigerDuck" });
  const more = sidebar.getByRole("button", { name: "More", exact: true });
  const title = page.getByRole("heading", { level: 1 });
  const content = page.getByRole("main");

  await more.click();
  await expect(more).toHaveAttribute("aria-current", "page");
  await expect(title).toHaveText("More");
  await expect(content.getByRole("heading", { level: 2 })).toHaveText(["Pages", "Academic", "Life"]);
  await expect(content.getByRole("region", { name: "Pages" }).getByRole("button"))
    .toHaveText(["Home", "Class table", "Calendar"]);
  await expect(content.getByRole("region", { name: "Academic" }).getByRole("button")).toHaveText(["Scores", "Information System"]);
  await expect(content.getByRole("region", { name: "Life" }).getByRole("button")).toHaveText(["Announcements"]);

  await content.getByRole("region", { name: "Life" }).getByRole("button", { name: "Announcements" }).click();
  await expect(title).toHaveText("Announcements");
  await expect(content.getByRole("region", { name: "Announcements", exact: true })).toBeVisible();
  await expect(more).toHaveAttribute("aria-current", "page");
  await expect(sidebar.getByRole("button", { name: "Announcements", exact: true })).not.toHaveAttribute("aria-current");

  await content.getByRole("button", { name: "Back", exact: true }).click();
  await expect(title).toHaveText("More");
  await expect(content.getByRole("region", { name: "Life" })).toBeVisible();
  await expect(content.getByRole("button", { name: "Back", exact: true })).toHaveCount(0);
});

test("a feature opened in More stays open when More is chosen again, and More starts over after leaving it", async ({
  page,
}) => {
  await skipStartupLogin(page);
  const sidebar = page.getByRole("navigation", { name: "TigerDuck" });
  const more = sidebar.getByRole("button", { name: "More", exact: true });
  const title = page.getByRole("heading", { level: 1 });

  await more.click();
  await page.getByRole("main").getByRole("button", { name: "Announcements", exact: true }).click();
  await expect(title).toHaveText("Announcements");
  await more.click();
  await expect(title).toHaveText("Announcements");

  await sidebar.getByRole("button", { name: "Calendar", exact: true }).click();
  await expect(title).toHaveText("Calendar");
  await more.click();
  await expect(title).toHaveText("More");
});

test.describe("Traditional Chinese", () => {
  test.use({ systemLanguages: ["zh-TW"] });

  test("側邊欄與「更多」頁使用 Apple 版的繁體中文名稱", async ({ page }) => {
    await skipStartupLogin(page);
    const sidebar = page.getByRole("navigation", { name: "TigerDuck" });
    await expect(sidebar.getByRole("button")).toHaveText(["首頁", "課表", "行事曆", "歷年成績", "公告", "更多", "設定"]);

    await sidebar.getByRole("button", { name: "更多", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("更多");
    await expect(page.getByRole("main").getByRole("heading", { level: 2 })).toHaveText(["頁面", "學業", "生活"]);
    await page.getByRole("main").getByRole("button", { name: "公告", exact: true }).click();
    await expect(page.getByRole("main").getByRole("button", { name: "返回", exact: true })).toBeVisible();
  });
});
