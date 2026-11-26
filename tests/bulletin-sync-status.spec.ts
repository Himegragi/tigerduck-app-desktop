import { expect, test } from "./fixtures/network";

test.use({ systemLanguages: ["zh-TW"] });

const bulletin = {
  id: 105,
  title: "生活助學金申請",
  title_clean: null,
  canonical_org: "student_affairs",
  summary: null,
  posted_at: "2026-11-26T00:00:00Z",
};

test("公告同步狀態顯示最後一次成功更新距今的時間", async ({ page, backendHandler }) => {
  const refresh = Promise.withResolvers<void>();
  backendHandler.respond = (_request, response) => {
    void refresh.promise.then(() => {
      response.writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify({ items: [bulletin], next_cursor: null }));
    });
  };

  await page.clock.install();
  await page.getByRole("button", { name: "公告", exact: true }).click();
  try {
    await page.getByRole("button", { name: "同步狀態" }).click();
    await expect(page.getByText("上次更新", { exact: true })).toBeVisible();
    await expect(page.getByText("尚未更新", { exact: true })).toBeVisible();
  } finally {
    refresh.resolve();
  }
  await expect(page.getByText("剛剛", { exact: true })).toBeVisible();

  await page.clock.fastForward(120_000);
  await expect(page.getByText("2 分鐘前", { exact: true })).toBeVisible();

  await page.clock.fastForward(7_200_000);
  await expect(page.getByText("2 小時前", { exact: true })).toBeVisible();

  await page.clock.fastForward(172_800_000);
  await expect(page.getByText("2 天前", { exact: true })).toBeVisible();
});
