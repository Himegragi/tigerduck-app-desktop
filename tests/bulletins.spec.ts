import { expect, test } from "./fixtures/network";

test.use({ systemLanguages: ["zh-TW"] });

const sampleBulletin = {
  id: 105,
  external_id: "131404",
  title: "【學務處】生活助學金",
  title_clean: "生活助學金申請",
  canonical_org: "student_affairs",
  content_tags: ["scholarship"],
  importance: "normal",
  summary: "助學金摘要",
  source_url: "https://bulletin.ntust.edu.tw/p/bulletin-105",
  posted_at: "2026-11-25T16:30:00Z",
  is_deleted: false,
  source: "ntust_general",
};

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
  await expect(article.getByRole("button", { name: "原文公告" })).toHaveCount(0);
  await expect(row).toBeVisible();
  const listBounds = await row.boundingBox();
  const articleBounds = await article.boundingBox();
  expect(articleBounds!.x).toBeGreaterThanOrEqual(listBounds!.x + listBounds!.width);
});

test("載入更多會加上下一頁並保留先前公告", async ({ page, backendHandler }) => {
  backendHandler.respond = (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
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

test("公告列表載入失敗時可以重試，下一頁失敗時保留已載入的公告", async ({
  page, backendHandler,
}) => {
  let available = false;
  backendHandler.respond = (request, response) => {
    if (!available) {
      response.writeHead(503).end();
      return;
    }
    const cursor = new URL(request.url ?? "/", "http://127.0.0.1").searchParams.get("cursor");
    response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(cursor === "105"
      ? { items: [{ ...sampleBulletin, id: 104, title_clean: "選課公告" }], next_cursor: null }
      : { items: [sampleBulletin], next_cursor: 105 }));
  };

  await page.getByRole("button", { name: "公告", exact: true }).click();
  const list = page.getByRole("region", { name: "公告", exact: true });
  await expect(list.getByRole("alert")).toHaveText("公告載入失敗", { timeout: 3000 });
  available = true;
  const retry = list.getByRole("button", { name: "重試" });
  await retry.click();
  const first = list.getByRole("button", { name: /生活助學金申請/ });
  await expect(first).toBeVisible();

  available = false;
  await list.getByRole("button", { name: "載入更多" }).click();
  await expect(list.getByRole("alert")).toHaveText("無法載入更多公告。");
  await expect(first).toBeVisible();
  available = true;
  await retry.click();
  await expect(list.getByRole("button", { name: /選課公告/ })).toBeVisible();
  await expect(list.getByRole("alert")).toHaveCount(0);
});

test("公告內容載入失敗時可以重試選取的公告", async ({ page, backendHandler }) => {
  let detailAvailable = false;
  backendHandler.respond = (request, response) => {
    const data = bulletinResponses(request.url);
    if (data === sampleDetail && !detailAvailable) {
      response.writeHead(503).end();
      return;
    }
    response.writeHead(data ? 200 : 404, { "Content-Type": "application/json" })
      .end(JSON.stringify(data));
  };

  await page.getByRole("button", { name: "公告", exact: true }).click();
  await page.getByRole("button", { name: /生活助學金申請/ }).click();
  const detail = page.getByRole("region", { name: "公告內容" });
  await expect(detail.getByRole("alert")).toHaveText("無法載入內文");
  detailAvailable = true;
  await detail.getByRole("button", { name: "重試" }).click({ timeout: 3000 });
  await expect(detail.getByRole("article")).toContainText("請在截止前繳交申請表。");
});

test("開啟原始公告會把學校網址交給系統瀏覽器", async ({
  desktop, page, backendHandler, schoolHandler, schoolOrigin,
}) => {
  backendHandler.respond = (request, response) => {
    const data = bulletinResponses(request.url);
    response.writeHead(data ? 200 : 404, { "Content-Type": "application/json" })
      .end(JSON.stringify(data));
  };
  schoolHandler.respond = (_request, response) => response.end("學校公告原文");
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
  await page.getByRole("button", { name: "原文公告" }).click({ timeout: 3000 });
  await expect.poll(() => desktop.evaluate(({ shell }) => Reflect.get(shell, "testBrowserNavigation")))
    .toEqual({ url: `${schoolOrigin}/p/bulletin-105`, body: "學校公告原文" });
});

test.describe("English bulletins", () => {
  test.use({ systemLanguages: ["en-US"] });

  test("publisher and date follow the UI locale while the date stays in Taipei", async ({ page, backendHandler }) => {
    backendHandler.respond = (request, response) => {
      const data = bulletinResponses(request.url);
      response.writeHead(data ? 200 : 404, { "Content-Type": "application/json" })
        .end(JSON.stringify(data));
    };

    await page.getByRole("button", { name: "Announcements", exact: true }).click();
    const detail = page.getByRole("region", { name: "Bulletin content" });
    await expect(detail.getByText("Select a bulletin")).toBeVisible();
    const row = page.getByRole("button", { name: /生活助學金申請/ });
    await expect(row).toContainText("Office of Student Affairs");
    await expect(row.locator("time")).toHaveText("11/26/2026");
    await row.click();
    await expect(detail.getByRole("button", { name: "View original" })).toBeVisible();
  });
});

test.describe("production bulletin endpoints", () => {
  test.use({ desktopBuild: "production" });

  test("ignores both test origins when browsing bulletins", async ({ desktop, page, backendHandler }) => {
    const backendRequests: string[] = [];
    backendHandler.respond = (request, response) => {
      backendRequests.push(request.url ?? "");
      const data = bulletinResponses(request.url);
      response.writeHead(data ? 200 : 404, { "Content-Type": "application/json" })
        .end(JSON.stringify(data));
    };

    await desktop.evaluate(({ shell }, { firstPage, sampleDetail }) => {
      const fetchNetwork = globalThis.fetch;
      // Serve the public API offline. Requests to the fake backend still hit its listener.
      globalThis.fetch = (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input);
        switch (url.href) {
          case "https://api.tigerduck.app/v4/bulletins?limit=30":
            return Promise.resolve(Response.json(firstPage));
          case "https://api.tigerduck.app/v4/bulletins/105":
            return Promise.resolve(Response.json(sampleDetail));
        }
        if (url.hostname === "127.0.0.1") return fetchNetwork(input, init);
        throw new Error(`Unexpected bulletin request: ${url.href}`);
      };
      shell.openExternal = async (url) => {
        Reflect.set(shell, "testBrowserNavigation", url);
      };
    }, { firstPage, sampleDetail });

    await page.getByRole("button", { name: "公告", exact: true }).click();
    await page.getByRole("button", { name: /生活助學金申請/ }).click();
    await page.getByRole("button", { name: "開啟原始公告" }).click();

    expect.soft(backendRequests).toEqual([]);
    await expect.poll(() => desktop.evaluate(({ shell }) => Reflect.get(shell, "testBrowserNavigation")))
      .toBe("https://bulletin.ntust.edu.tw/p/bulletin-105");
  });
});
