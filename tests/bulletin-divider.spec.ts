import { skipStartupLogin } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";
import type { Locator, Page } from "@playwright/test";

test.use({ systemLanguages: ["zh-TW"] });

const bulletin = {
  id: 105,
  external_id: "131404",
  title: "生活助學金申請",
  title_clean: null,
  canonical_org: null,
  content_tags: [],
  importance: "normal",
  summary: "助學金摘要",
  source_url: "https://bulletin.ntust.edu.tw/p/bulletin-105",
  posted_at: "2026-11-25T16:30:00Z",
  is_deleted: false,
  source: "ntust_general",
};

async function openBulletins(page: Page, backendHandler: { respond: import("node:http").RequestListener }) {
  backendHandler.respond = (request, response) => {
    const path = request.url?.split("?")[0];
    const data = path === "/v4/bulletins"
      ? { items: [bulletin], next_cursor: null }
      : path === "/v4/bulletins/taxonomy" ? { orgs: [], tags: [] } : null;
    response.writeHead(data ? 200 : 404, { "Content-Type": "application/json" }).end(JSON.stringify(data));
  };
  await skipStartupLogin(page);
  await expect(page.getByRole("button", { name: /生活助學金申請/ })).toBeVisible({ timeout: 3000 });
  return {
    list: page.getByRole("region", { name: "公告", exact: true }),
    detail: page.getByRole("region", { name: "請選擇一則公告" }),
    divider: page.getByRole("separator"),
  };
}

async function width(locator: Locator) {
  const bounds = await locator.boundingBox();
  if (!bounds) throw new Error("Missing bounds");
  return bounds.width;
}

async function dragBy(page: Page, divider: Locator, offset: number) {
  const bounds = await divider.boundingBox();
  if (!bounds) throw new Error("Missing divider bounds");
  const x = bounds.x + bounds.width / 2;
  const y = bounds.y + bounds.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + offset, y, { steps: 5 });
  await page.mouse.up();
}

test("拖曳公告列表與內容間的分隔線可調整兩邊寬度，列表寬度介於 260 與 340", { tag: "@mouse-drag" }, async ({ page, backendHandler }) => {
  const { list, detail, divider } = await openBulletins(page, backendHandler);
  await expect(divider).toHaveCount(1);
  expect(await width(list)).toBeCloseTo(300, 0);
  const total = await width(list) + await width(detail);

  await dragBy(page, divider, -20);
  expect(await width(list)).toBeCloseTo(280, 0);
  expect(await width(detail)).toBeCloseTo(total - 280, 0);

  await dragBy(page, divider, 200);
  expect(await width(list)).toBeCloseTo(340, 0);
  expect(await width(detail)).toBeCloseTo(total - 340, 0);

  await dragBy(page, divider, -300);
  expect(await width(list)).toBeCloseTo(260, 0);
  expect(await width(detail)).toBeCloseTo(total - 260, 0);
});

test("視窗變窄時公告內容至少保留 420 寬，列表不小於 260", { tag: "@mouse-drag" }, async ({ desktop, page, backendHandler }) => {
  const { list, detail, divider } = await openBulletins(page, backendHandler);
  await dragBy(page, divider, 100);
  expect(await width(list)).toBeCloseTo(340, 0);

  const resize = (contentWidth: number) => desktop.evaluate(({ BrowserWindow }, contentWidth) => {
    const window = BrowserWindow.getAllWindows()[0];
    window.setContentSize(contentWidth, window.getContentSize()[1]);
  }, contentWidth);
  const container = async () => await width(list) + 1 + await width(detail);

  await resize(950);
  await expect.poll(container).toBeLessThan(780);
  const narrow = await container();
  expect(await width(list)).toBeCloseTo(narrow - 1 - 420, 0);
  expect(await width(detail)).toBeCloseTo(420, 0);

  await dragBy(page, divider, -20);
  expect(await width(list)).toBeCloseTo(narrow - 1 - 420 - 20, 0);
  await dragBy(page, divider, 100);
  expect(await width(list)).toBeCloseTo(narrow - 1 - 420, 0);
  expect(await width(detail)).toBeCloseTo(420, 0);

  await resize(800);
  await expect.poll(container).toBeLessThan(630);
  expect(await width(list)).toBeCloseTo(260, 0);
});
