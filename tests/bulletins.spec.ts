import { expect, sampleBulletin, test } from "./fixtures/bulletins";

test("匿名裝置可瀏覽公告標題、發布單位與日期", async ({ page, backendHandler }) => {
  backendHandler.respond = (request, response) => {
    if (request.url?.split("?")[0] !== "/v4/bulletins") {
      response.writeHead(404).end();
      return;
    }
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify({ items: [sampleBulletin], next_cursor: null }));
  };

  await page.getByRole("button", { name: "公告", exact: true }).click();
  const row = page.getByRole("button", { name: /生活助學金申請/ });
  await expect(row).toBeVisible({ timeout: 3000 });
  await expect(row).toContainText("學務處");
  await expect(row).toContainText("2026/11/26");
});
