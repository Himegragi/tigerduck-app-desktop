import { expect, sampleBulletin, test } from "./fixtures/bulletins";

const firstPage = { items: [sampleBulletin], next_cursor: null };
const sampleDetail = {
  ...sampleBulletin,
  body_clean: "請在截止前繳交申請表。\n<script>公告內的程式</script>\n<img alt=\"公告內的圖片\">",
  body_md: null,
  raw_publisher: null,
};

test("匿名裝置可瀏覽公告標題、發布單位與日期", async ({ page, backendHandler }) => {
  backendHandler.respond = (request, response) => {
    if (request.url?.split("?")[0] !== "/v4/bulletins") {
      response.writeHead(404).end();
      return;
    }
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify(firstPage));
  };

  await page.getByRole("button", { name: "公告", exact: true }).click();
  const row = page.getByRole("button", { name: /生活助學金申請/ });
  await expect(row).toBeVisible({ timeout: 3000 });
  await expect(row).toContainText("學務處");
  await expect(row).toContainText("2026/11/26");
});

test("在列表旁以純文字閱讀選取的公告", async ({ page, backendHandler }) => {
  backendHandler.respond = (request, response) => {
    response.setHeader("Content-Type", "application/json");
    switch (request.url?.split("?")[0]) {
      case "/v4/bulletins":
        response.end(JSON.stringify(firstPage));
        break;
      case "/v4/bulletins/105":
        response.end(JSON.stringify(sampleDetail));
        break;
      default:
        response.writeHead(404).end();
    }
  };

  await page.getByRole("button", { name: "公告", exact: true }).click();
  const row = page.getByRole("button", { name: /生活助學金申請/ });
  await row.click();
  const article = page.getByRole("article");
  await expect(article).toContainText("請在截止前繳交申請表。", { timeout: 3000 });
  await expect(article).toContainText("<script>公告內的程式</script>");
  await expect(article.getByRole("img")).toHaveCount(0);
  await expect(row).toBeVisible();
  const listBounds = await row.boundingBox();
  const articleBounds = await article.boundingBox();
  expect(articleBounds!.x).toBeGreaterThanOrEqual(listBounds!.x + listBounds!.width);
});
