import type { IncomingMessage, ServerResponse } from "node:http";
import type { ElectronApplication, Page } from "@playwright/test";
import { skipStartupLogin } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";

test.use({ systemLanguages: ["zh-TW"] });

const bulletin = {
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

function serveBulletin(
  backendHandler: { respond: (request: IncomingMessage, response: ServerResponse) => void },
  detail: Record<string, unknown> | undefined,
  listItem: typeof bulletin = bulletin,
) {
  backendHandler.respond = (request, response) => {
    const path = request.url?.split("?")[0];
    const data = path === "/v4/bulletins" ? { items: [listItem], next_cursor: null }
      : path === "/v4/bulletins/taxonomy" ? { orgs: [{ id: "student_affairs", label: "學務處" }], tags: [] }
        : path === "/v4/bulletins/105" ? detail
          : undefined;
    if (!data) {
      response.writeHead(path === "/v4/bulletins/105" ? 503 : 404).end();
      return;
    }
    response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(data));
  };
}

function detailWithBody(body: string) {
  return { ...bulletin, body_clean: body, body_md: null, raw_publisher: null };
}

async function recordBrowserHandoffs(desktop: ElectronApplication) {
  await desktop.evaluate(({ shell }) => {
    const opened: string[] = [];
    Reflect.set(shell, "testOpened", opened);
    shell.openExternal = async (url) => { opened.push(url); };
  });
}

function browserHandoffs(desktop: ElectronApplication) {
  return desktop.evaluate(({ shell }) => Reflect.get(shell, "testOpened") as string[]);
}

async function openBulletin(page: Page) {
  await skipStartupLogin(page);
  await page.getByRole("button", { name: /生活助學金申請/ }).click();
  return page.getByRole("region", { name: "生活助學金申請" });
}

test("點公告內文的連結會用瀏覽器開啟該網址", async ({ desktop, page, backendHandler }) => {
  serveBulletin(backendHandler, detailWithBody(
    "請詳閱[申請說明](https://www.ntust.edu.tw/apply?year=115&type=a)後再送件。",
  ));
  await recordBrowserHandoffs(desktop);

  const detail = await openBulletin(page);
  await detail.getByRole("link", { name: "申請說明" }).click({ timeout: 3000 });

  await expect.poll(() => browserHandoffs(desktop))
    .toEqual(["https://www.ntust.edu.tw/apply?year=115&type=a"]);
  await expect(page.getByRole("region", { name: "生活助學金申請" })).toBeVisible();
});

test("公告內文的程式碼與危險標記不會被執行", async ({ desktop, page, backendHandler }) => {
  serveBulletin(backendHandler, detailWithBody([
    "請在截止前繳交申請表。",
    "",
    "<script>window.bulletinScriptRan = true</script>",
    "",
    "<img src=\"x\" onerror=\"window.bulletinImageRan = true\" alt=\"公告圖片\">",
    "",
    "<a href=\"javascript:window.bulletinHtmlLinkRan = true\">HTML 連結</a>",
    "",
    "[腳本連結](javascript:window.bulletinLinkRan=true) [本機檔案](file:///C:/Windows/System32/calc.exe)",
  ].join("\n")));
  await recordBrowserHandoffs(desktop);

  const detail = await openBulletin(page);
  const article = detail.getByRole("article");
  await expect(article).toContainText("請在截止前繳交申請表。", { timeout: 3000 });
  await expect(article).toContainText("<script>window.bulletinScriptRan = true</script>");
  await expect(article.getByRole("img")).toHaveCount(0);
  await expect(article.getByRole("link")).toHaveCount(0);
  await article.getByText("腳本連結").click();
  await article.getByText("本機檔案").click();
  await article.getByText(/HTML 連結/).click();
  await expect(page.evaluate(() => window.tigerDuck.openBulletinLink("file:///C:/Windows/System32/calc.exe")))
    .rejects.toThrow("Invalid bulletin link request");

  expect(await page.evaluate(() => [
    Reflect.get(window, "bulletinScriptRan"),
    Reflect.get(window, "bulletinImageRan"),
    Reflect.get(window, "bulletinHtmlLinkRan"),
    Reflect.get(window, "bulletinLinkRan"),
  ])).toEqual([undefined, undefined, undefined, undefined]);
  expect(await browserHandoffs(desktop)).toEqual([]);
  await expect(detail).toBeVisible();
});

test("公告內文以 Markdown 呈現標題、清單、粗體與表格", async ({ page, backendHandler }) => {
  serveBulletin(backendHandler, detailWithBody([
    "## 申請資格",
    "",
    "*   低收入戶學生",
    "+ 中低收入戶學生",
    "",
    "**請注意：**逾期不受理。",
    "",
    "| 項目 | 金額 |",
    "| --- | --- |",
    "| 生活助學金 | 6000 |",
    "",
    "![活動海報](https://www.ntust.edu.tw/poster.png)",
  ].join("\n")));

  const article = (await openBulletin(page)).getByRole("article");
  await expect(article.getByRole("heading", { name: "申請資格" })).toBeVisible({ timeout: 3000 });
  await expect(article.getByRole("list")).toHaveCount(1);
  await expect(article.getByRole("listitem")).toHaveText(["低收入戶學生", "中低收入戶學生"]);
  await expect(article.getByRole("strong")).toHaveText("請注意：");
  await expect(article).not.toContainText("**");
  await expect(article.getByRole("table").getByRole("row", { name: "生活助學金 6000" })).toBeVisible();
  await expect(article).toContainText("活動海報");
  await expect(article.getByRole("img")).toHaveCount(0);
});

test("可以用滑鼠選取公告內文的文字，連結文字也可以", { tag: "@mouse-drag" }, async ({ desktop, page, backendHandler }) => {
  serveBulletin(backendHandler, detailWithBody(
    "請在截止前繳交申請表，詳見[申請說明](https://www.ntust.edu.tw/apply)。",
  ));
  await recordBrowserHandoffs(desktop);

  const article = (await openBulletin(page)).getByRole("article");
  const paragraph = article.getByRole("paragraph");
  await expect(paragraph).toContainText("請在截止前繳交申請表", { timeout: 3000 });
  const box = (await paragraph.boundingBox())!;
  await page.mouse.move(box.x + 1, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2, { steps: 10 });
  await page.mouse.up();

  expect(await page.evaluate(() => window.getSelection()?.toString()))
    .toBe("請在截止前繳交申請表，詳見申請說明。");
  expect(await browserHandoffs(desktop)).toEqual([]);
});

test("公告內文載入失敗時以 Markdown 顯示列表摘要", async ({ page, backendHandler }) => {
  serveBulletin(backendHandler, undefined, { ...bulletin, summary: "**請注意：**逾期不受理" });

  const detail = await openBulletin(page);
  await expect(detail.getByRole("alert")).toHaveText("無法載入內文", { timeout: 3000 });
  await expect(detail.getByRole("button", { name: "重試" })).toBeVisible();
  await expect(detail.getByRole("strong")).toHaveText("請注意：");
  await expect(detail).toContainText("逾期不受理");
  await expect(detail).not.toContainText("**");
});
