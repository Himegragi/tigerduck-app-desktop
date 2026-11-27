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
  backendHandler: { respond: (request: import("node:http").IncomingMessage, response: import("node:http").ServerResponse) => void },
  detail: Record<string, unknown> | undefined,
) {
  backendHandler.respond = (request, response) => {
    const path = request.url?.split("?")[0];
    const data = path === "/v4/bulletins" ? { items: [bulletin], next_cursor: null }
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
