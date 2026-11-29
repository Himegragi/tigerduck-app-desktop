import { skipStartupLogin } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";

test.use({ systemLanguages: ["zh-TW"] });

const taxonomy = {
  orgs: [
    { id: "student_affairs", label: "學務處" },
    { id: "library", label: "圖書館" },
  ],
  tags: [],
  default_tags: [],
};

const bulletins = {
  items: [
    { id: 15, title: "生活助學金申請", canonical_org: "student_affairs", summary: "清寒學生可申請補助" },
    { id: 14, title: "Python 程式工作坊", canonical_org: "library", summary: "週三晚上開課" },
    { id: 13, title: "圖書館導覽", canonical_org: "library", summary: "新生助學導覽活動" },
    { id: 12, title: "辦公時間異動", canonical_org: "student_affairs", summary: null },
  ].map((item) => ({ ...item, title_clean: null, content_tags: [], posted_at: null })),
  next_cursor: null,
};

test.beforeEach(({ backendHandler }) => {
  backendHandler.respond = (request, response) => {
    const path = request.url?.split("?")[0];
    const data = path === "/v4/bulletins" ? bulletins : path === "/v4/bulletins/taxonomy" ? taxonomy : null;
    response.writeHead(data ? 200 : 404, { "Content-Type": "application/json" }).end(JSON.stringify(data));
  };
});

test("搜尋公告只列出標題或摘要符合的公告，清除後回到原本列表", async ({ page }) => {
  await skipStartupLogin(page);
  const list = page.getByRole("region", { name: "公告", exact: true });
  const rows = list.locator(".bulletin-row");
  const search = list.getByRole("searchbox", { name: "搜尋公告" });
  await expect(rows).toHaveText([/^生活助學金申請/, /^Python 程式工作坊/, /^圖書館導覽/, /^辦公時間異動/]);

  await search.fill("助學");
  await expect(rows).toHaveText([/^生活助學金申請/, /^圖書館導覽/]);

  await search.fill("  python ");
  await expect(rows).toHaveText([/^Python 程式工作坊/]);

  await search.fill("週三");
  await expect(rows).toHaveText([/^Python 程式工作坊/]);

  const noMatches = list.getByRole("status").filter({ hasText: "找不到符合的結果" });
  await search.fill("獎學金");
  await expect(rows).toHaveCount(0);
  await expect(noMatches).toBeVisible();

  await search.fill("");
  await expect(rows).toHaveText([/^生活助學金申請/, /^Python 程式工作坊/, /^圖書館導覽/, /^辦公時間異動/]);
  await expect(noMatches).toHaveCount(0);
});

test("搜尋與處室、只看未讀篩選同時生效", async ({ page }) => {
  await skipStartupLogin(page);
  const list = page.getByRole("region", { name: "公告", exact: true });
  const rows = list.locator(".bulletin-row");
  const search = list.getByRole("searchbox", { name: "搜尋公告" });
  await expect(rows).toHaveCount(4);

  await search.fill("助學");
  await page.getByText("處室", { exact: true }).click();
  await page.getByRole("checkbox", { name: "圖書館" }).check();
  await expect(rows).toHaveText([/^圖書館導覽/]);

  await page.getByRole("checkbox", { name: "圖書館" }).uncheck();
  await expect(rows).toHaveText([/^生活助學金申請/, /^圖書館導覽/]);
  await rows.filter({ hasText: "圖書館導覽" }).click();
  await page.getByRole("checkbox", { name: "只看未讀" }).check();
  await expect(rows).toHaveText([/^生活助學金申請/]);

  await search.fill("");
  await expect(rows).toHaveText([/^生活助學金申請/, /^Python 程式工作坊/, /^辦公時間異動/]);
});
