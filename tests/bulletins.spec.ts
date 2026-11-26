import { expect, sampleBulletin, test } from "./fixtures/bulletins";

const firstPage = { items: [sampleBulletin], next_cursor: null };
const sampleDetail = {
  ...sampleBulletin,
  body_clean: "請在截止前繳交申請表。\n<script>公告內的程式</script>\n<img alt=\"公告內的圖片\">",
  body_md: null,
  raw_publisher: null,
};

function bulletinResponses(requestUrl: string | undefined) {
  switch (requestUrl?.split("?")[0]) {
    case "/v4/bulletins": return firstPage;
    case "/v4/bulletins/105": return sampleDetail;
  }
}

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
    let data = bulletinResponses(request.url);
    if (!data) {
      response.writeHead(404).end();
      return;
    }
    if (data === sampleDetail) data = { ...sampleDetail, source_url: "https://example.com/" };
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify(data));
  };

  await page.getByRole("button", { name: "公告", exact: true }).click();
  const row = page.getByRole("button", { name: /生活助學金申請/ });
  await row.click();
  const article = page.getByRole("article");
  await expect(article).toContainText("請在截止前繳交申請表。", { timeout: 3000 });
  await expect(article).toContainText("<script>公告內的程式</script>");
  await expect(article.getByRole("img")).toHaveCount(0);
  await expect(article.getByRole("button", { name: "開啟原始公告" })).toHaveCount(0);
  await expect(row).toBeVisible();
  const listBounds = await row.boundingBox();
  const articleBounds = await article.boundingBox();
  expect(articleBounds!.x).toBeGreaterThanOrEqual(listBounds!.x + listBounds!.width);
});

test("載入更多會加上下一頁並保留先前公告", async ({ page, backendHandler }) => {
  backendHandler.respond = (request, response) => {
    const url = new URL(request.url!, "http://127.0.0.1");
    const cursor = url.searchParams.get("cursor");
    const next = { ...sampleBulletin, id: 104, title: "查看選課日程", title_clean: null };
    if (url.pathname !== "/v4/bulletins" || (cursor !== null && cursor !== "105")) {
      response.writeHead(404).end();
      return;
    }
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify(cursor === null
      ? { items: [sampleBulletin], next_cursor: 105 }
      : { items: [next], next_cursor: null }));
  };

  await page.getByRole("button", { name: "公告", exact: true }).click();
  const more = page.getByRole("button", { name: "載入更多" });
  await more.click({ timeout: 3000 });
  await expect(page.getByRole("button", { name: /查看選課日程/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /生活助學金申請/ })).toBeVisible();
  await expect(more).toHaveCount(0);
});

test("開啟原始公告會把學校網址交給系統瀏覽器", async ({
  desktop, page, backendHandler, schoolOrigin,
}) => {
  backendHandler.respond = (request, response) => {
    const data = bulletinResponses(request.url);
    response.writeHead(data ? 200 : 404, { "Content-Type": "application/json" })
      .end(JSON.stringify(data));
  };
  await desktop.evaluate(({ shell }) => {
    // Replace the OS browser handoff with a request to the fake school server.
    shell.openExternal = async (url) => {
      const browser = new URL(url);
      if (browser.hostname !== "127.0.0.1") throw new Error("Expected the fake school host");
      const response = await fetch(browser);
      Reflect.set(shell, "testBrowserNavigation", { url, body: await response.text() });
    };
  });

  await page.getByRole("button", { name: "公告", exact: true }).click();
  await page.getByRole("button", { name: /生活助學金申請/ }).click();
  await page.getByRole("button", { name: "開啟原始公告" }).click({ timeout: 3000 });
  await expect.poll(() => desktop.evaluate(({ shell }) => Reflect.get(shell, "testBrowserNavigation")))
    .toEqual({ url: `${schoolOrigin}/p/bulletin-105`, body: "學校公告原文" });
});
