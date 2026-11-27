import { skipStartupLogin } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";

test.use({ systemLanguages: ["zh-TW"] });

const shortSummary = "一行就能說完的摘要";
const longSummary = "本學期生活助學金開放申請，請同學於期限內備妥文件並至學務處繳交。".repeat(12);

function bulletin(id: number, title: string, summary: string | null, postedAt = "2026-11-26T06:05:00Z") {
  return {
    id,
    external_id: String(id),
    title,
    title_clean: null,
    canonical_org: "student_affairs",
    content_tags: [],
    importance: "normal",
    summary,
    source_url: `https://bulletin.ntust.edu.tw/p/bulletin-${id}`,
    posted_at: postedAt,
    is_deleted: false,
    source: "manual",
  };
}

const bulletins = [
  bulletin(2, "短摘要公告", shortSummary),
  bulletin(1, "長摘要公告", longSummary),
];

test.beforeEach(({ backendHandler }) => {
  backendHandler.respond = (request, response) => {
    const path = request.url?.split("?")[0];
    const detail = bulletins.find(({ id }) => path === `/v4/bulletins/${id}`);
    const data = path === "/v4/bulletins"
      ? { items: bulletins, next_cursor: null }
      : path === "/v4/bulletins/taxonomy"
        ? { orgs: [{ id: "student_affairs", label: "學務處" }], tags: [] }
        : detail && { ...detail, body_clean: "公告內文", body_md: null, raw_publisher: null };
    response.writeHead(data ? 200 : 404, { "Content-Type": "application/json" }).end(JSON.stringify(data));
  };
});

test("公告列表每則顯示摘要，過長時只顯示兩行", async ({ page }) => {
  await skipStartupLogin(page);
  const shortRow = page.getByRole("button", { name: /短摘要公告/ });
  const longRow = page.getByRole("button", { name: /長摘要公告/ });
  const oneLine = shortRow.getByText(shortSummary, { exact: true });
  const clamped = longRow.getByText(longSummary, { exact: true });
  await expect(oneLine).toBeVisible({ timeout: 3000 });
  await expect(clamped).toBeVisible();

  const oneLineHeight = (await oneLine.boundingBox())!.height;
  const clampedHeight = (await clamped.boundingBox())!.height;
  expect(clampedHeight).toBeGreaterThan(oneLineHeight * 1.5);
  expect(clampedHeight).toBeLessThan(oneLineHeight * 2.5);
  expect(await clamped.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
});

test("公告內容以台北時間顯示發布日期與時分", async ({ page }) => {
  await skipStartupLogin(page);
  await page.getByRole("button", { name: /短摘要公告/ }).click();
  const article = page.getByRole("region", { name: "短摘要公告" }).getByRole("article");
  await expect(article).toContainText("公告內文", { timeout: 3000 });
  await expect(article.locator("time")).toHaveText("2026年11月26日 下午2:05");
});

test.describe("English bulletin publish time", () => {
  test.use({ systemLanguages: ["en-US"] });

  test("the bulletin shows its publish date and time in Taipei", async ({ page }) => {
    await skipStartupLogin(page, "Skip for now");
    await page.getByRole("button", { name: /短摘要公告/ }).click();
    const article = page.getByRole("region", { name: "短摘要公告" }).getByRole("article");
    await expect(article).toContainText("公告內文", { timeout: 3000 });
    await expect(article.locator("time")).toHaveText(/^Nov 26, 2026, 2:05\sPM$/);
  });
});
