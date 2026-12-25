import { once } from "node:events";
import { createServer, type RequestListener } from "node:http";
import { bulletinBackend, showBulletins, signInAndShowBulletins } from "./fixtures/bulletins";
import { fakeSchoolLogin } from "./fixtures/school-login";
import { expect, test, withDesktop } from "./fixtures/electron";

// Each case signs in and launches Electron twice with the same profile.
test.slow();

const bulletin = {
  id: 105,
  title: "生活助學金申請",
  title_clean: null,
  canonical_org: "student_affairs",
  content_tags: ["scholarship"],
  summary: "助學金摘要",
  posted_at: "2026-11-26T00:00:00Z",
  is_deleted: false,
};
const olderBulletin = { ...bulletin, id: 104, title: "選課日程", content_tags: [] };

async function withBulletinBackend(respond: RequestListener, run: (endpoints: {
  backend: string;
  school: string;
}) => Promise<void>) {
  const school = fakeSchoolLogin();
  const serve = bulletinBackend(respond);
  await using backend = createServer((request, response) =>
    request.headers["x-tigerduck-test-school-origin"] ? school(request, response) : serve(request, response));
  await once(backend.listen(0, "127.0.0.1"), "listening");
  const address = backend.address();
  if (!address || typeof address === "string") throw new Error("Missing test server address");
  const origin = `http://127.0.0.1:${address.port}`;
  const endpoints = { backend: origin, school: origin };
  await run(endpoints);
  return endpoints;
}

// eslint-disable-next-line no-empty-pattern
test("離線重開後仍可篩選快取公告並全部已讀", async ({}, testInfo) => {
  const endpoints = await withBulletinBackend((request, response) => {
    const query = new URLSearchParams(request.url?.split("?")[1]);
    const result = request.url === "/v4/bulletins/taxonomy"
      ? { orgs: [], tags: [{ id: "scholarship", label: "獎助學金" }] }
      : query.has("cursor")
        ? { items: [olderBulletin], next_cursor: null }
        : { items: [bulletin], next_cursor: bulletin.id };
    response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(result));
  }, async (endpoints) => {
    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      await signInAndShowBulletins(page);
      await expect(page.getByRole("button", { name: /生活助學金申請/ })).toBeVisible();
      await expect(page.getByRole("button", { name: /選課日程/ })).toBeVisible();
      await page.getByText("類別", { exact: true }).click();
      await expect(page.getByRole("checkbox", { name: "獎助學金" })).toBeVisible();
    }, testInfo, { systemLanguages: ["zh-TW"], testEndpoints: endpoints, testKeystore: "available" });
  });

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await showBulletins(page);
    const list = page.getByRole("region", { name: "公告", exact: true });
    await expect(page.getByRole("alert")).toHaveText("無法連線，請檢查網路連線");
    await expect(list.getByRole("button", { name: /生活助學金申請/ })).toBeVisible();
    await expect(list.getByRole("button", { name: /選課日程/ })).toBeVisible();
    await page.getByText("類別", { exact: true }).click();
    await page.getByRole("checkbox", { name: "獎助學金" }).check();
    const grantRow = list.getByRole("button", { name: /生活助學金申請/ });
    const courseRow = list.getByRole("button", { name: /選課日程/ });
    await expect(courseRow).toHaveCount(0);
    await page.getByRole("button", { name: "全部已讀" }).click();
    await expect(grantRow).toHaveAccessibleDescription("");
    await page.getByRole("checkbox", { name: "只看未讀" }).check();
    await expect(grantRow).toHaveCount(0);
    await page.getByRole("button", { name: "清除選取 (1)" }).click();
    await expect(courseRow).toHaveAccessibleDescription("未讀");
  }, testInfo, { systemLanguages: ["zh-TW"], testEndpoints: endpoints, testKeystore: "available" });
});

// eslint-disable-next-line no-empty-pattern
test("關閉伺服器後重開仍可閱讀已開啟的公告全文", async ({}, testInfo) => {
  const body = "請在截止前繳交申請表。";
  const endpoints = await withBulletinBackend((request, response) => {
    const result = request.url === "/v4/bulletins/105"
      ? {
        ...bulletin,
        body_clean: body,
        body_md: null,
        raw_publisher: null,
        source_url: "https://bulletin.ntust.edu.tw/p/bulletin-105",
      }
      : { items: [bulletin], next_cursor: null };
    response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(result));
  }, async (endpoints) => {
    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      await signInAndShowBulletins(page);
      await page.getByRole("button", { name: /生活助學金申請/ }).click();
      await expect(page.getByRole("article")).toContainText(body);
    }, testInfo, { systemLanguages: ["zh-TW"], testEndpoints: endpoints, testKeystore: "available" });
  });

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await showBulletins(page);
    await page.getByRole("button", { name: /生活助學金申請/ }).click();
    const article = page.getByRole("article");
    await expect(article).toContainText(body);
    await expect(article.getByRole("button", { name: "原文公告" })).toBeVisible();
  }, testInfo, { systemLanguages: ["zh-TW"], testEndpoints: endpoints, testKeystore: "available" });
});

// eslint-disable-next-line no-empty-pattern
test("更新回應尚未抵達時先顯示上次存下的公告", async ({}, testInfo) => {
  const refresh = Promise.withResolvers<void>();
  const firstPage = { items: [bulletin], next_cursor: null };
  const refreshedPage = {
    items: [{ ...bulletin, title: "生活助學金申請延長" }],
    next_cursor: null,
  };
  let restarting = false;

  await withBulletinBackend((_request, response) => {
    response.setHeader("Content-Type", "application/json");
    if (restarting) {
      void refresh.promise.then(() => response.end(JSON.stringify(refreshedPage)));
    } else {
      response.end(JSON.stringify(firstPage));
    }
  }, async (endpoints) => {
    const originalTitle = "生活助學金申請";
    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      await signInAndShowBulletins(page);
      await expect(page.getByText(originalTitle, { exact: true })).toBeVisible();
    }, testInfo, { systemLanguages: ["zh-TW"], testEndpoints: endpoints, testKeystore: "available" });

    restarting = true;
    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      await showBulletins(page);
      try {
        await expect(page.getByText(originalTitle, { exact: true })).toBeVisible();
      } finally {
        refresh.resolve();
      }
      await expect(page.getByText("生活助學金申請延長", { exact: true })).toBeVisible();
      await expect(page.getByText(originalTitle, { exact: true })).toHaveCount(0);
    }, testInfo, { systemLanguages: ["zh-TW"], testEndpoints: endpoints, testKeystore: "available" });
  });
});
