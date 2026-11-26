import { withDesktop } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";

test.use({ systemLanguages: ["zh-TW"] });

const metadata = { title_clean: null, canonical_org: "student_affairs", posted_at: null, summary: null };
const grant = { ...metadata, id: 105, title: "生活助學金申請" };
const courses = { ...metadata, id: 104, title: "選課日程" };
const next = { ...metadata, id: 103, title: "校園講座" };

test.beforeEach(({ backendHandler }) => {
  backendHandler.respond = (request, response) => {
    switch (request.url?.split("?")[0]) {
      case "/v4/bulletins":
        response.writeHead(200, { "Content-Type": "application/json" })
          .end(JSON.stringify({ items: [grant, courses], next_cursor: null }));
        break;
      case "/v4/bulletins/105":
        response.writeHead(200, { "Content-Type": "application/json" })
          .end(JSON.stringify({
            ...grant, body_clean: "請在截止前繳交申請表。", body_md: null, raw_publisher: null, source_url: "",
          }));
        break;
      default:
        response.writeHead(404).end();
    }
  };
});

test("開啟公告內容會將該則公告標為已讀", async ({ page }) => {
  await page.getByRole("button", { name: "公告", exact: true }).click();
  const row = page.getByRole("button", { name: /生活助學金申請/ });
  await expect(row).toHaveAccessibleDescription("未讀");

  await row.click();
  await expect(page.getByRole("article")).toContainText("請在截止前繳交申請表。");
  await expect(row).toHaveAccessibleDescription("已讀");
  await expect(page.getByRole("button", { name: /選課日程/ })).toHaveAccessibleDescription("未讀");
});

test("可逐則切換公告的已讀狀態", async ({ page }) => {
  await page.getByRole("button", { name: "公告", exact: true }).click();
  const item = page.getByRole("listitem").filter({ hasText: "生活助學金申請" });
  const row = item.getByRole("button", { name: /生活助學金申請/ });
  await item.getByRole("button", { name: "標示為已讀" }).click({ timeout: 3000 });
  await expect(row).toHaveAccessibleDescription("已讀");
  await expect(page.getByText("請選擇一則公告")).toBeVisible();
  await expect(page.getByRole("button", { name: /選課日程/ })).toHaveAccessibleDescription("未讀");

  await item.getByRole("button", { name: "標示為未讀" }).click();
  await expect(row).toHaveAccessibleDescription("未讀");
});

test("只看未讀會隱藏已讀公告並保留開啟的內容", async ({ page }) => {
  await page.getByRole("button", { name: "公告", exact: true }).click();
  const unreadOnly = page.getByRole("checkbox", { name: "只看未讀" });
  await expect(unreadOnly).toBeEnabled({ timeout: 3000 });
  await unreadOnly.check();

  const row = page.getByRole("button", { name: /生活助學金申請/ });
  await row.click();
  await expect(page.getByRole("article")).toContainText("請在截止前繳交申請表。");
  await expect(row).toHaveCount(0);
  await expect(page.getByRole("button", { name: /選課日程/ })).toBeVisible();

  await unreadOnly.uncheck();
  await expect(row).toHaveAccessibleDescription("已讀");
});

test("一併標為已讀只影響列表目前顯示的公告", async ({ backendHandler, page }) => {
  backendHandler.respond = (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== "/v4/bulletins") {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "Content-Type": "application/json" })
      .end(JSON.stringify(url.searchParams.has("cursor")
        ? { items: [next], next_cursor: null }
        : { items: [grant, courses], next_cursor: 104 }));
  };

  await page.getByRole("button", { name: "公告", exact: true }).click();
  await page.getByRole("checkbox", { name: "只看未讀" }).check();
  const markAll = page.getByRole("button", { name: "將顯示的公告標為已讀" });
  await markAll.click({ timeout: 3000 });
  await expect(page.getByRole("listitem")).toHaveCount(0);
  await expect(markAll).toBeDisabled();

  await page.getByRole("button", { name: "載入更多" }).click();
  await expect(page.getByRole("button", { name: /校園講座/ })).toHaveAccessibleDescription("未讀");
  await expect(page.getByRole("listitem")).toHaveCount(1);
});

test("重開桌面版後仍保留公告的已讀狀態", async ({ servers }, testInfo) => {
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await page.getByRole("button", { name: "公告", exact: true }).click();
    await page.getByRole("button", { name: "將顯示的公告標為已讀" }).click();
    const courseItem = page.getByRole("listitem").filter({ hasText: "選課日程" });
    await courseItem.getByRole("button", { name: "標示為未讀" }).click();
    await expect(courseItem.getByRole("button", { name: /選課日程/ })).toHaveAccessibleDescription("未讀");
  }, testInfo, { systemLanguages: ["zh-TW"], testEndpoints: servers });

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await page.getByRole("button", { name: "公告", exact: true }).click();
    const grantRow = page.getByRole("button", { name: /生活助學金申請/ });
    await expect(grantRow).toHaveAccessibleDescription("已讀");
    await expect(page.getByRole("button", { name: /選課日程/ })).toHaveAccessibleDescription("未讀");
    await page.getByRole("checkbox", { name: "只看未讀" }).check();
    await expect(grantRow).toHaveCount(0);
  }, testInfo, { systemLanguages: ["zh-TW"], testEndpoints: servers });
});
