import { setTimeout } from "node:timers/promises";
import { skipStartupLogin } from "./fixtures/electron";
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
    case "/v4/bulletins/taxonomy": return { orgs: [{ id: "student_affairs", label: "學務處" }], tags: [] };
    case "/v4/bulletins/105": return sampleDetail;
  }
}

test("匿名裝置可瀏覽公告標題、發布單位與日期", async ({ page, backendHandler }) => {
  backendHandler.respond = (request, response) => {
    const data = bulletinResponses(request.url);
    response.writeHead(data ? 200 : 404, { "Content-Type": "application/json" }).end(JSON.stringify(data));
  };

  await skipStartupLogin(page);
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

  await skipStartupLogin(page);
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

test("自動載入下一頁並保留先前公告", async ({ page, backendHandler }) => {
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

  await skipStartupLogin(page);
  const more = page.getByRole("button", { name: "載入更多" });
  await expect(page.getByRole("button", { name: /查看選課日程/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /生活助學金申請/ })).toBeVisible();
  await expect(more).toHaveCount(0);
});

test("自動載入遇到重複的分頁游標時停止", async ({ page, backendHandler }) => {
  backendHandler.respond = (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const cursor = url.searchParams.get("cursor");
    const data = url.pathname === "/v4/bulletins/taxonomy"
      ? { orgs: [{ id: "library", label: "圖書館" }], tags: [] }
      : {
        items: [cursor === "105" ? { ...sampleBulletin, id: 104 } : sampleBulletin],
        next_cursor: cursor === "105" ? 104 : 105,
      };
    response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(data));
  };

  await skipStartupLogin(page);
  await page.getByText("處室", { exact: true }).click();
  await page.getByRole("checkbox", { name: "圖書館" }).check();
  await expect(page.getByText("沒有符合條件的公告", { exact: true })).toBeVisible();
});

test("公告列表載入失敗時可手動重試，下一頁失敗時會在背景重試", async ({
  page, backendHandler,
}) => {
  let available = false;
  let nextPageAvailable = false;
  const firstPageFailure = Promise.withResolvers<void>();
  backendHandler.respond = (request, response) => {
    if (!available) {
      response.writeHead(503).end();
      return;
    }
    const cursor = new URL(request.url ?? "/", "http://127.0.0.1").searchParams.get("cursor");
    if (cursor === "105" && !nextPageAvailable) {
      response.writeHead(503).end();
      firstPageFailure.resolve();
      return;
    }
    response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(cursor === "105"
      ? { items: [{ ...sampleBulletin, id: 104, title_clean: "選課公告" }], next_cursor: null }
      : { items: [sampleBulletin], next_cursor: 105 }));
  };

  await skipStartupLogin(page);
  const list = page.getByRole("region", { name: "公告", exact: true });
  await expect(list.getByRole("alert")).toHaveText("公告載入失敗", { timeout: 3000 });
  available = true;
  const retry = list.getByRole("button", { name: "重試" });
  await retry.click();
  const first = list.getByRole("button", { name: /生活助學金申請/ });
  await expect(first).toBeVisible();

  await firstPageFailure.promise;
  await expect(page.getByRole("button", { name: "重新整理", exact: true })).toBeEnabled();
  await expect(list.getByRole("alert")).toHaveCount(0);
  await expect(first).toBeVisible();
  nextPageAvailable = true;
  await expect(list.getByRole("button", { name: /選課公告/ })).toBeVisible();
  await expect(list.getByRole("alert")).toHaveCount(0);
});

test("背景分頁連續失敗三次後停止，刷新與同步狀態仍然可用", async ({ page, backendHandler }) => {
  await page.clock.install();
  const failures: string[] = [];
  page.on("console", (message) => {
    if (message.text().startsWith("Unable to prefetch bulletin page")) failures.push(message.text());
  });
  const attempts: number[] = [];
  const firstAttempt = Promise.withResolvers<void>();
  const releaseFirstAttempt = Promise.withResolvers<void>();
  backendHandler.respond = (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== "/v4/bulletins") return response.writeHead(404).end();
    if (url.searchParams.has("cursor")) {
      attempts.push(Date.now());
      if (attempts.length === 1) {
        firstAttempt.resolve();
        void releaseFirstAttempt.promise.then(() => response.writeHead(503).end());
        return;
      }
      return response.writeHead(503).end();
    }
    response.writeHead(200, { "Content-Type": "application/json" })
      .end(JSON.stringify({ items: [sampleBulletin], next_cursor: 105 }));
  };

  await skipStartupLogin(page);
  const refresh = page.getByRole("button", { name: "重新整理", exact: true });
  const status = page.getByRole("button", { name: "同步狀態" });
  const list = page.getByRole("region", { name: "公告", exact: true });
  try {
    await firstAttempt.promise;
    await expect(refresh).toBeEnabled({ timeout: 500 });
    await expect(status).toHaveAccessibleDescription("正常");
  } finally {
    releaseFirstAttempt.resolve();
  }

  await expect.poll(() => failures.length, { timeout: 7000 }).toBe(3);
  expect(attempts[1] - attempts[0]).toBeGreaterThanOrEqual(1900);
  expect(attempts[2] - attempts[1]).toBeGreaterThanOrEqual(1900);
  // Advance beyond a fourth retry interval without delaying the suite.
  await page.clock.runFor(3000);
  await expect(list.getByRole("button", { name: /生活助學金申請/ })).toBeVisible();
  await expect(list.getByRole("alert")).toHaveCount(0);
  await expect(status).toHaveAccessibleDescription("正常");
  // IPC and the HTTP server use real time, even with the renderer clock advanced.
  await setTimeout(750);
  expect(attempts).toHaveLength(3);
});

test("scrolling near the end resumes bulletin paging after three failures", async ({ page, backendHandler }) => {
  await page.clock.install();
  const items = Array.from({ length: 30 }, (_, index) => ({
    ...sampleBulletin, id: 105 - index, title_clean: `Fixture bulletin ${index + 1}`,
  }));
  let attempts = 0;
  backendHandler.respond = (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== "/v4/bulletins") return response.writeHead(404).end();
    const cursor = url.searchParams.get("cursor");
    if (cursor === "76" && ++attempts <= 3) return response.writeHead(503).end();
    const data = cursor === null ? { items, next_cursor: 76 } : cursor === "76"
      ? { items: [{ ...sampleBulletin, id: 75, title_clean: "Resumed page" }], next_cursor: 75 }
      : { items: [{ ...sampleBulletin, id: 74, title_clean: "Following background page" }], next_cursor: null };
    response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(data));
  };

  await page.evaluate((ids) => window.tigerDuck.setBulletinsRead(ids, true), items.slice(15).map(({ id }) => id));
  const thirdFailure = page.waitForEvent("console", {
    predicate: (message) => attempts === 3 && message.text().startsWith("Unable to prefetch bulletin page"),
  });
  await skipStartupLogin(page);
  const list = page.getByRole("region", { name: "公告", exact: true });
  await expect(list.getByRole("button", { name: /^Fixture bulletin 1\b/ })).toBeVisible();
  const unreadOnly = list.getByRole("checkbox", { name: "只看未讀" });
  await unreadOnly.check();
  await expect(list.getByRole("listitem")).toHaveCount(15);
  await thirdFailure;
  await list.evaluate((element) => { element.scrollTop = element.scrollHeight; });
  await page.clock.runFor(500);
  await setTimeout(450);
  expect(attempts).toBe(3);

  await unreadOnly.uncheck();
  await expect(list.getByRole("listitem")).toHaveCount(30);
  await list.evaluate((element) => { element.scrollTop = element.scrollHeight; });
  await expect(list.getByRole("button", { name: "Resumed page" })).toBeVisible();
  await expect(list.getByRole("button", { name: "Following background page" })).toBeVisible();
});

test("a visible feed tail resumes paging after recovery even without a scrollbar", async ({ page, backendHandler }) => {
  await page.clock.install();
  let attempts = 0;
  let available = false;
  backendHandler.respond = (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== "/v4/bulletins") return response.writeHead(404).end();
    const hasCursor = url.searchParams.has("cursor");
    if (hasCursor) {
      attempts += 1;
      if (!available) return response.writeHead(503).end();
    }
    const data = hasCursor
      ? { items: [{ ...sampleBulletin, id: 104, title_clean: "Recovered page" }], next_cursor: null }
      : { items: [sampleBulletin], next_cursor: 105 };
    response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(data));
  };
  const thirdFailure = page.waitForEvent("console", {
    predicate: (message) => attempts === 3 && message.text().startsWith("Unable to prefetch bulletin page"),
  });
  await skipStartupLogin(page);
  const list = page.getByRole("region", { name: "公告", exact: true });
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await expect(list.getByRole("listitem")).toBeInViewport();
  expect(await list.evaluate((element) => element.scrollHeight)).toBe(
    await list.evaluate((element) => element.clientHeight),
  );
  await thirdFailure;
  available = true;
  await page.clock.fastForward(12_000);
  await expect(list.getByRole("button", { name: "Recovered page" })).toBeVisible({ timeout: 1500 });
  expect(attempts).toBe(4);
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

  await skipStartupLogin(page);
  await page.getByRole("button", { name: /生活助學金申請/ }).click();
  const detail = page.getByRole("region", { name: "生活助學金申請" });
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

  await skipStartupLogin(page);
  await page.getByRole("button", { name: /生活助學金申請/ }).click();
  await page.getByRole("button", { name: "原文公告" }).click({ timeout: 3000 });
  await expect.poll(() => desktop.evaluate(({ shell }) => Reflect.get(shell, "testBrowserNavigation")))
    .toEqual({ url: `${schoolOrigin}/p/bulletin-105`, body: "學校公告原文" });
});

test("無法開啟原文連結時，公告內容仍可閱讀且不顯示錯誤", async ({ desktop, page, backendHandler }) => {
  backendHandler.respond = (request, response) => {
    const data = bulletinResponses(request.url);
    response.writeHead(data ? 200 : 404, { "Content-Type": "application/json" })
      .end(JSON.stringify(data));
  };
  await desktop.evaluate(({ shell }) => {
    shell.openExternal = async () => { throw new Error("Fixture browser failure"); };
  });

  await skipStartupLogin(page);
  await page.getByRole("button", { name: /生活助學金申請/ }).click();
  const detail = page.getByRole("region", { name: "生活助學金申請" });
  await detail.getByRole("button", { name: "原文公告" }).click();
  // Wait for an IPC round trip after the OS rejects the handoff.
  await page.evaluate(() => window.tigerDuck.getAppVersion());
  await expect(detail.getByRole("article")).toContainText("請在截止前繳交申請表。");
  await expect(detail.getByRole("alert")).toHaveCount(0);
});

test.describe("English bulletins", () => {
  test.use({ systemLanguages: ["en-US"] });

  test("publisher uses the server taxonomy and the date uses the UI locale in Taipei", async ({ page, backendHandler }) => {
    backendHandler.respond = (request, response) => {
      const data = bulletinResponses(request.url);
      response.writeHead(data ? 200 : 404, { "Content-Type": "application/json" })
        .end(JSON.stringify(data));
    };

    await skipStartupLogin(page, "Skip for now");
    await expect(page.getByRole("region", { name: "Select a bulletin" })).toBeVisible();
    const row = page.getByRole("button", { name: /生活助學金申請/ });
    await expect(row).toContainText("學務處");
    await expect(row.locator("time")).toHaveText("11/26/2026");
    await row.click();
    const detail = page.getByRole("region", { name: "生活助學金申請" });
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

    await skipStartupLogin(page);
    await page.getByRole("button", { name: /生活助學金申請/ }).click();
    await page.getByRole("button", { name: "原文公告" }).click();

    expect.soft(backendRequests).toEqual([]);
    await expect.poll(() => desktop.evaluate(({ shell }) => Reflect.get(shell, "testBrowserNavigation")))
      .toBe("https://bulletin.ntust.edu.tw/p/bulletin-105");
  });
});
