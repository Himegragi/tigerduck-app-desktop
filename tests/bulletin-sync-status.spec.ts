import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/network";
import { fakeSchoolLogin, withFakeTigerDuckLogin } from "./fixtures/school-login";
import { signInToSchool } from "./fixtures/sign-in";

test.use({ systemLanguages: ["zh-TW"] });

const bulletin = {
  id: 105,
  title: "生活助學金申請",
  title_clean: null,
  canonical_org: "student_affairs",
  summary: null,
  posted_at: "2026-11-26T00:00:00Z",
};

test.beforeEach(({ schoolHandler }) => {
  schoolHandler.respond = fakeSchoolLogin();
});

// Like the Mac app, Announcements shows its dot only to a signed-in student.
async function openAnnouncementsSignedIn(page: Page) {
  await expect(await signInToSchool(page)).toHaveCount(0);
  await page.getByRole("navigation").getByRole("button", { name: "公告", exact: true }).click();
}

test("公告同步狀態顯示最後一次成功更新距今的時間", async ({ page, backendHandler }) => {
  const refresh = Promise.withResolvers<void>();
  backendHandler.respond = withFakeTigerDuckLogin((request, response) => {
    if (!request.url?.startsWith("/v4/bulletins")) return response.writeHead(404).end();
    void refresh.promise.then(() => {
      response.writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify({ items: [bulletin], next_cursor: null }));
    });
  });

  await page.clock.install();
  await openAnnouncementsSignedIn(page);
  try {
    await page.getByRole("button", { name: "同步狀態" }).click();
    await expect(page.getByText("上次更新", { exact: true })).toBeVisible();
    await expect(page.getByText("尚未更新", { exact: true })).toBeVisible();
  } finally {
    refresh.resolve();
  }
  await expect(page.getByText("剛剛", { exact: true })).toBeVisible();

  // Leave room for skew between the renderer clock and the main-process timestamp.
  await page.clock.fastForward(150_000);
  await expect(page.getByText("2 分鐘前", { exact: true })).toBeVisible();

  await page.clock.fastForward(7_200_000);
  await expect(page.getByText("2 小時前", { exact: true })).toBeVisible();

  await page.clock.fastForward(172_800_000);
  await expect(page.getByText("2 天前", { exact: true })).toBeVisible();
});

test("公告離線重新整理保留資料與更新時間，恢復連線後可再更新", async ({ page, backendHandler }) => {
  let connected = true;
  let title = bulletin.title;
  backendHandler.respond = withFakeTigerDuckLogin((request, response) => {
    if (!connected) {
      response.destroy();
      return;
    }
    if (!request.url?.startsWith("/v4/bulletins")) return response.writeHead(404).end();
    response.writeHead(200, { "Content-Type": "application/json" })
      .end(JSON.stringify({ items: [{ ...bulletin, title }], next_cursor: null }));
  });

  await page.clock.install();
  await openAnnouncementsSignedIn(page);
  const firstBulletin = page.getByRole("button", { name: /生活助學金申請/ });
  const refresh = page.getByRole("button", { name: "重新整理", exact: true });
  const status = page.getByRole("button", { name: "同步狀態" });
  await expect(firstBulletin).toBeVisible();

  await page.clock.fastForward(150_000);
  connected = false;
  await refresh.click();
  const error = page.getByRole("alert");
  await expect(error).toHaveText("無法連線，請檢查網路連線", { timeout: 3000 });
  await expect(error).toBeInViewport();
  await expect(refresh).toBeEnabled();
  await expect(firstBulletin).toBeVisible();
  await status.click();
  await expect(page.getByText("2 分鐘前", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");

  connected = true;
  title = "助學金申請延期";
  await refresh.click();
  await expect(page.getByRole("button", { name: /助學金申請延期/ })).toBeVisible();
  await expect(firstBulletin).toHaveCount(0);
  await expect(error).toHaveCount(0);
});
