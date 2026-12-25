import { mkdir, writeFile } from "node:fs/promises";
import { setTimeout } from "node:timers/promises";
import { desktopProfilePath } from "./fixtures/electron";
import { expect, serveProductionSchool, showBulletins, signInAndShowBulletins, test } from "./fixtures/bulletins";
import { fakeSchoolLogin, fakeStudentId, fakeTigerDuckSession, withFakeTigerDuckLogin } from "./fixtures/school-login";
import { signOutInSettings } from "./fixtures/settings";
import { loginScreen, signInToSchool } from "./fixtures/sign-in";
import { signInWithTigerSyncOff } from "./fixtures/tigersync-marks";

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

test.describe("session-required backend", () => {
  test.use({ systemLanguages: ["en-US"] });

  for (const [problem, body] of [
    ["malformed JSON", '{"private student data":'],
    ["invalid summary", JSON.stringify({
      items: [{ ...sampleBulletin, id: "private student data" }], next_cursor: null,
    })],
  ]) {
    test(`an uncached 200 with ${problem} shows a safe decoding diagnostic until Retry succeeds`, async ({
      page, bulletinHandler,
    }) => {
      let requests = 0;
      bulletinHandler.respond = (request, response) => {
        if (request.url === "/v4/bulletins?limit=30" && ++requests === 1) return response.writeHead(200).end(body);
        response.end(JSON.stringify(bulletinResponses(request.url)));
      };

      await signInAndShowBulletins(page);
      const list = page.getByRole("region", { name: "Announcements", exact: true });
      const retry = list.getByRole("button", { name: "Retry", exact: true });
      await expect(retry).toBeVisible();
      expect(requests).toBe(1);
      const alert = list.getByRole("alert");
      await expect(alert).toContainText("Unable to load content");
      await expect(list).not.toContainText("private student data");
      await expect(alert).toContainText("Failed to parse bulletin response: Invalid server response");
      await retry.click();
      await expect(list.getByRole("button", { name: /生活助學金申請/ })).toBeVisible();
      await expect(alert).toHaveCount(0);
      expect(requests).toBe(2);
    });
  }

  test("an uncached bulletin failure shows the HTTP response as plain text until Retry succeeds", async ({
    page, bulletinHandler,
  }) => {
    const diagnostic = '維護 <img alt="server logo"> & %1$d';
    const snippet = diagnostic + "x".repeat(512 - Buffer.byteLength(diagnostic));
    const requests: (string | undefined)[] = [];
    bulletinHandler.respond = (request, response) => {
      if (request.url === "/v4/bulletins?limit=30") {
        requests.push(request.headers.authorization);
        if (requests.length === 1) return response.writeHead(503).end(snippet + "outside the preview");
      }
      response.end(JSON.stringify(bulletinResponses(request.url)));
    };

    await signInAndShowBulletins(page);
    const list = page.getByRole("region", { name: "Announcements", exact: true });
    const retry = list.getByRole("button", { name: "Retry", exact: true });
    const authorization = `Bearer ${fakeTigerDuckSession.access_token}`;
    await expect(retry).toBeVisible();
    expect(requests).toEqual([authorization]);
    const alert = list.getByRole("alert");
    await expect(alert.getByText(`Bulletin server returned HTTP 503: ${snippet}`, { exact: true })).toBeVisible();
    await expect(alert.getByText("Unable to load content", { exact: true })).toBeVisible();
    await expect(list.getByRole("img", { name: "server logo" })).toHaveCount(0);
    await expect(retry).toBeInViewport();
    await retry.click();
    await expect(list.getByRole("button", { name: /生活助學金申請/ })).toBeVisible();
    await expect(alert).toHaveCount(0);
    await expect(retry).toHaveCount(0);
    expect(requests).toEqual([authorization, authorization]);
  });

  test("school login alone never falls back to public requests or unowned snapshots", async ({
    page, backendHandler, schoolHandler,
  }, testInfo) => {
    const folder = desktopProfilePath(testInfo, "feature-cache", "bulletins");
    await mkdir(folder, { recursive: true });
    await writeFile(desktopProfilePath(testInfo, "feature-cache", "bulletins", "list.json"), JSON.stringify({
      lastUpdatedAt: "2026-11-25T16:30:00Z",
      data: {
        items: [{ id: 105, title: "Unowned bulletin", canonicalOrg: null, summary: null, postedAt: null }],
        nextCursor: null,
      },
    }));
    schoolHandler.respond = fakeSchoolLogin();
    const requests: string[] = [];
    backendHandler.respond = (request, response) => {
      if (request.url?.startsWith("/v4/bulletins")) requests.push(request.url);
      response.writeHead(503).end();
    };
    await signInAndShowBulletins(page);
    await expect(page.getByText("Unable to load content", { exact: true })).toBeVisible();
    await expect(page.getByRole("alert").getByText("Auto sign-in failed", { exact: true })).toBeVisible();
    await expect(page.getByText("Unowned bulletin")).toHaveCount(0);
    expect(requests).toEqual([]);
  });

  test("changing students hides cached and late bulletins even when IDs are reused", async ({
    desktop, page, backendHandler, schoolHandler,
  }) => {
    schoolHandler.respond = fakeSchoolLogin({ studentIds: [fakeStudentId, "SECOND"] });
    const release = Promise.withResolvers<void>();
    const pending = Promise.withResolvers<void>();
    let second = false;
    let available = false;
    const other = { ...sampleBulletin, title_clean: "Second student's bulletin", summary: null };
    backendHandler.respond = (request, response) => {
      if (request.url === "/v4/auth/login") {
        request.resume();
        return response.end(JSON.stringify({ ...fakeTigerDuckSession, access_token: second ? "second" : "first" }));
      }
      if (!request.url?.startsWith("/v4/bulletins")) return response.writeHead(404).end();
      if (second) {
        if (available && request.headers.authorization === "Bearer second" && request.url.startsWith("/v4/bulletins?")) {
          return response.end(JSON.stringify({ items: [other], next_cursor: null }));
        }
        return response.writeHead(503).end();
      }
      if (request.url === "/v4/bulletins/105") {
        pending.resolve();
        void release.promise.then(() => response.end(JSON.stringify(sampleDetail)));
        return;
      }
      response.end(JSON.stringify(bulletinResponses(request.url)));
    };
    const open = () => page.getByRole("navigation").getByRole("button", { name: "Announcements" }).click();
    const previous = page.getByRole("button", { name: /生活助學金申請/ });
    try {
      await signInWithTigerSyncOff(page);
      await open();
      await expect(previous).toContainText("學務處");
      await previous.click();
      await pending.promise;
      const settings = await signOutInSettings(desktop, page);
      // The window that asked has to stay open until the sign-out is through.
      await expect(await loginScreen(page)).toBeVisible();
      await settings.close();
      second = true;
      await expect(await signInToSchool(page, { studentId: "SECOND" })).toHaveCount(0);
      await open();
      await expect(page.getByText("Unable to load content", { exact: true })).toBeVisible();
      await expect(previous).toHaveCount(0);
    } finally {
      release.resolve();
    }
    available = true;
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    const current = page.getByRole("button", { name: /Second student's bulletin/ });
    await expect(current).not.toContainText("學務處");
    await expect(current).toHaveAccessibleDescription("Unread");
    await current.click();
    await expect(page.getByRole("region", { name: other.title_clean }).getByRole("alert")).toBeVisible();
    await expect(page.getByText(/請在截止前繳交申請表/)).toHaveCount(0);
  });

  test("with TigerSync off the account can read pages, labels and details", async ({
    page, backendHandler, schoolHandler,
  }) => {
    schoolHandler.respond = fakeSchoolLogin();
    const requests: string[] = [];
    backendHandler.respond = withFakeTigerDuckLogin((request, response) => {
      const path = request.url ?? "";
      if (!path.startsWith("/v4/bulletins")) return response.writeHead(404).end();
      if (request.headers.authorization !== `Bearer ${fakeTigerDuckSession.access_token}`) {
        requests.push("unauthorized " + path);
        return response.writeHead(401).end();
      }
      requests.push(path);
      const data = path === "/v4/bulletins?limit=30" ? { ...firstPage, next_cursor: 105 }
        : path === "/v4/bulletins?limit=30&cursor=105"
          ? { items: [{ ...sampleBulletin, id: 104, title_clean: "Older bulletin" }], next_cursor: null }
          : bulletinResponses(path);
      response.writeHead(data ? 200 : 404).end(JSON.stringify(data));
    });
    await signInWithTigerSyncOff(page);
    await page.getByRole("navigation").getByRole("button", { name: "Announcements" }).click();
    await expect.poll(() => requests.slice().sort()).toEqual([
      "/v4/bulletins/taxonomy", "/v4/bulletins?limit=30", "/v4/bulletins?limit=30&cursor=105",
    ]);
    await expect(page.getByRole("button", { name: "Older bulletin" })).toBeVisible();
    const row = page.getByRole("button", { name: /生活助學金申請/ });
    await expect(row).toContainText("學務處");
    await row.click();
    await expect(page.getByRole("article")).toContainText("請在截止前繳交申請表。");
    expect(requests).toContain("/v4/bulletins/105");
  });
});

test("登入後可瀏覽公告標題、發布單位與日期", async ({ page, bulletinHandler }) => {
  bulletinHandler.respond = (request, response) => {
    const data = bulletinResponses(request.url);
    response.writeHead(data ? 200 : 404, { "Content-Type": "application/json" }).end(JSON.stringify(data));
  };

  await signInAndShowBulletins(page);
  const row = page.getByRole("button", { name: /生活助學金申請/ });
  await expect(row).toBeVisible({ timeout: 3000 });
  await expect(row).toContainText("學務處");
  await expect(row).toContainText("11月26日");
});

test("在列表旁以純文字閱讀選取的公告", async ({ page, bulletinHandler }) => {
  bulletinHandler.respond = (request, response) => {
    let data = bulletinResponses(request.url);
    if (!data) {
      response.writeHead(404).end();
      return;
    }
    if (data === sampleDetail) data = { ...sampleDetail, source_url: "https://example.com/" };
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify(data));
  };

  await signInAndShowBulletins(page);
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

test("自動載入下一頁並保留先前公告", async ({ page, bulletinHandler }) => {
  bulletinHandler.respond = (request, response) => {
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

  await signInAndShowBulletins(page);
  const more = page.getByRole("button", { name: "載入更多" });
  await expect(page.getByRole("button", { name: /查看選課日程/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /生活助學金申請/ })).toBeVisible();
  await expect(more).toHaveCount(0);
});

test("自動載入遇到重複的分頁游標時停止", async ({ page, bulletinHandler }) => {
  bulletinHandler.respond = (request, response) => {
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

  await signInAndShowBulletins(page);
  await page.getByText("處室", { exact: true }).click();
  await page.getByRole("checkbox", { name: "圖書館" }).check();
  await expect(page.getByText("沒有符合條件的公告", { exact: true })).toBeVisible();
});

test("公告列表載入失敗時可手動重試，下一頁失敗時會在背景重試", async ({
  page, bulletinHandler,
}) => {
  let available = false;
  let nextPageAvailable = false;
  const firstPageFailure = Promise.withResolvers<void>();
  bulletinHandler.respond = (request, response) => {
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

  await signInAndShowBulletins(page);
  const list = page.getByRole("region", { name: "公告", exact: true });
  const failure = list.getByRole("alert");
  await expect(failure.getByText("無法載入內文", { exact: true })).toBeVisible({ timeout: 3000 });
  await expect(failure.getByText("公告伺服器回傳 HTTP 503：", { exact: true })).toBeVisible();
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

test("背景分頁連續失敗三次後停止，重新整理仍然可用", async ({ page, bulletinHandler }) => {
  await page.clock.install();
  const failures: string[] = [];
  page.on("console", (message) => {
    if (message.text().startsWith("Unable to prefetch bulletin page")) failures.push(message.text());
  });
  const attempts: number[] = [];
  const firstAttempt = Promise.withResolvers<void>();
  const releaseFirstAttempt = Promise.withResolvers<void>();
  bulletinHandler.respond = (request, response) => {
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

  await signInAndShowBulletins(page);
  const refresh = page.getByRole("button", { name: "重新整理", exact: true });
  const list = page.getByRole("region", { name: "公告", exact: true });
  try {
    await firstAttempt.promise;
    await expect(refresh).toBeEnabled({ timeout: 500 });
  } finally {
    releaseFirstAttempt.resolve();
  }

  await expect.poll(() => failures.length, { timeout: 7000 }).toBe(3);
  expect(attempts[1] - attempts[0]).toBeGreaterThanOrEqual(1900);
  expect(attempts[2] - attempts[1]).toBeGreaterThanOrEqual(1900);
  // Advance beyond a fourth retry interval without delaying the suite.
  await page.clock.runFor(3000);
  await expect(list.getByRole("button", { name: /生活助學金申請/ })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(refresh).toBeEnabled();
  // IPC and the HTTP server use real time, even with the renderer clock advanced.
  await setTimeout(750);
  expect(attempts).toHaveLength(3);
});

test("scrolling near the end resumes bulletin paging after three failures", async ({ page, bulletinHandler }) => {
  await page.clock.install();
  const items = Array.from({ length: 30 }, (_, index) => ({
    ...sampleBulletin, id: 105 - index, title_clean: `Fixture bulletin ${index + 1}`,
  }));
  let attempts = 0;
  bulletinHandler.respond = (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== "/v4/bulletins") return response.writeHead(404).end();
    const cursor = url.searchParams.get("cursor");
    if (cursor === "76" && ++attempts <= 3) return response.writeHead(503).end();
    const data = cursor === null ? { items, next_cursor: 76 } : cursor === "76"
      ? { items: [{ ...sampleBulletin, id: 75, title_clean: "Resumed page" }], next_cursor: 75 }
      : { items: [{ ...sampleBulletin, id: 74, title_clean: "Following background page" }], next_cursor: null };
    response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(data));
  };

  await expect(await signInToSchool(page)).toHaveCount(0);
  await page.evaluate((ids) => window.tigerDuck.setBulletinsRead(ids, true), items.slice(15).map(({ id }) => id));
  const thirdFailure = page.waitForEvent("console", {
    predicate: (message) => attempts === 3 && message.text().startsWith("Unable to prefetch bulletin page"),
  });
  await showBulletins(page);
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

test("a visible feed tail resumes paging after recovery even without a scrollbar", async ({ page, bulletinHandler }) => {
  await page.clock.install();
  let attempts = 0;
  let available = false;
  bulletinHandler.respond = (request, response) => {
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
  await signInAndShowBulletins(page);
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

test("公告內容載入失敗時可以重試選取的公告", async ({ page, bulletinHandler }) => {
  let detailAvailable = false;
  bulletinHandler.respond = (request, response) => {
    const data = bulletinResponses(request.url);
    if (data === sampleDetail && !detailAvailable) {
      response.writeHead(503).end();
      return;
    }
    response.writeHead(data ? 200 : 404, { "Content-Type": "application/json" })
      .end(JSON.stringify(data));
  };

  await signInAndShowBulletins(page);
  await page.getByRole("button", { name: /生活助學金申請/ }).click();
  const detail = page.getByRole("region", { name: "生活助學金申請" });
  await expect(detail.getByRole("alert")).toHaveText("無法載入內文");
  detailAvailable = true;
  await detail.getByRole("button", { name: "重試" }).click({ timeout: 3000 });
  await expect(detail.getByRole("article")).toContainText("請在截止前繳交申請表。");
});

test("開啟原始公告會把學校網址交給系統瀏覽器", async ({
  desktop, page, bulletinHandler, schoolHandler, schoolOrigin,
}) => {
  bulletinHandler.respond = (request, response) => {
    const data = bulletinResponses(request.url);
    response.writeHead(data ? 200 : 404, { "Content-Type": "application/json" })
      .end(JSON.stringify(data));
  };
  const login = fakeSchoolLogin();
  schoolHandler.respond = (request, response) => request.url === "/p/bulletin-105"
    ? response.end("學校公告原文") : login(request, response);
  await desktop.evaluate(({ shell }) => {
    // Replace the OS browser handoff with a request to the fake school server.
    shell.openExternal = async (url) => {
      const browser = new URL(url);
      if (browser.hostname !== "127.0.0.1") throw new Error("Expected the fake school host");
      const response = await fetch(browser);
      Reflect.set(shell, "testBrowserNavigation", { url, body: await response.text() });
    };
  });

  await signInAndShowBulletins(page);
  await page.getByRole("button", { name: /生活助學金申請/ }).click();
  await page.getByRole("button", { name: "原文公告" }).click({ timeout: 3000 });
  await expect.poll(() => desktop.evaluate(({ shell }) => Reflect.get(shell, "testBrowserNavigation")))
    .toEqual({ url: `${schoolOrigin}/p/bulletin-105`, body: "學校公告原文" });
});

test("無法開啟原文連結時，公告內容仍可閱讀且不顯示錯誤", async ({ desktop, page, bulletinHandler }) => {
  bulletinHandler.respond = (request, response) => {
    const data = bulletinResponses(request.url);
    response.writeHead(data ? 200 : 404, { "Content-Type": "application/json" })
      .end(JSON.stringify(data));
  };
  await desktop.evaluate(({ shell }) => {
    shell.openExternal = async () => { throw new Error("Fixture browser failure"); };
  });

  await signInAndShowBulletins(page);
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

  test("publisher uses the server taxonomy and the date uses the UI locale in Taipei", async ({ page, bulletinHandler }) => {
    bulletinHandler.respond = (request, response) => {
      const data = bulletinResponses(request.url);
      response.writeHead(data ? 200 : 404, { "Content-Type": "application/json" })
        .end(JSON.stringify(data));
    };

    await signInAndShowBulletins(page);
    await expect(page.getByRole("region", { name: "Select a bulletin" })).toBeVisible();
    const row = page.getByRole("button", { name: /生活助學金申請/ });
    await expect(row).toContainText("學務處");
    await expect(row.locator("time")).toHaveText("Nov 26");
    await row.click();
    const detail = page.getByRole("region", { name: "生活助學金申請" });
    await expect(detail.getByRole("button", { name: "View original" })).toBeVisible();
  });
});

test.describe("production bulletin endpoints", () => {
  test.use({ desktopBuild: "production" });

  test("ignores both test origins when browsing bulletins", async ({ desktop, page, backendHandler, schoolHandler, schoolOrigin }) => {
    schoolHandler.respond = fakeSchoolLogin();
    const backendRequests: string[] = [];
    backendHandler.respond = (request, response) => {
      backendRequests.push(request.url ?? "");
      const data = bulletinResponses(request.url);
      response.writeHead(data ? 200 : 404, { "Content-Type": "application/json" })
        .end(JSON.stringify(data));
    };

    await serveProductionSchool(desktop, schoolOrigin);
    await desktop.evaluate(({ shell }, { firstPage, sampleDetail, session }) => {
      const fetchNetwork = globalThis.fetch;
      // Serve the production API offline. Requests to the fake backend still hit its listener.
      globalThis.fetch = (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input);
        switch (url.href) {
          case "https://api.tigerduck.app/v4/auth/login":
            return Promise.resolve(Response.json(session));
          case "https://api.tigerduck.app/v4/bulletins?limit=30":
            return Promise.resolve(Response.json(firstPage));
          case "https://api.tigerduck.app/v4/bulletins/105":
            return Promise.resolve(Response.json(sampleDetail));
        }
        if (url.hostname !== "api.tigerduck.app") return fetchNetwork(input, init);
        return Promise.resolve(new Response(null, { status: 404 }));
      };
      shell.openExternal = async (url) => {
        Reflect.set(shell, "testBrowserNavigation", url);
      };
    }, { firstPage, sampleDetail, session: fakeTigerDuckSession });

    await signInAndShowBulletins(page);
    await page.getByRole("button", { name: /生活助學金申請/ }).click();
    await page.getByRole("button", { name: "原文公告" }).click();

    expect.soft(backendRequests).toEqual([]);
    await expect.poll(() => desktop.evaluate(({ shell }) => Reflect.get(shell, "testBrowserNavigation")))
      .toBe("https://bulletin.ntust.edu.tw/p/bulletin-105");
  });
});
