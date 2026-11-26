import { expect, test } from "./fixtures/network";

test.use({ systemLanguages: ["zh-TW"] });

const taxonomy = {
  orgs: [
    { id: "student_affairs", label: "學務處" },
    { id: "academic_affairs", label: "教務處" },
    { id: "library", label: "圖書館" },
  ],
  tags: [
    { id: "scholarship", label: "獎助學金" },
    { id: "event", label: "講座" },
  ],
  default_tags: ["scholarship"],
};

const firstPage = {
  items: [
    { id: 15, title: "助學金申請", canonical_org: "student_affairs", content_tags: ["scholarship"] },
    { id: 14, title: "職涯講座", canonical_org: "academic_affairs", content_tags: ["event", "registration"] },
    { id: 13, title: "圖書館導覽", canonical_org: "library", content_tags: ["event"] },
    { id: 12, title: "辦公時間異動", canonical_org: "student_affairs", content_tags: [] },
    { id: 11, title: "校園講座", canonical_org: null, content_tags: ["event"] },
  ].map((item) => ({ ...item, title_clean: null, posted_at: null, summary: null })),
  next_cursor: null,
};

test("公告可複選發布單位與內容標籤", async ({ page, backendHandler }) => {
  backendHandler.respond = (request, response) => {
    const path = request.url?.split("?")[0];
    const data = path === "/v4/bulletins" ? firstPage : path === "/v4/bulletins/taxonomy" ? taxonomy : null;
    response.writeHead(data ? 200 : 404, { "Content-Type": "application/json" }).end(JSON.stringify(data));
  };

  await page.getByRole("button", { name: "公告", exact: true }).click();
  const rows = page.getByRole("region", { name: "公告", exact: true }).getByRole("list").getByRole("button");
  await expect(rows).toHaveText([/^助學金申請/, /^職涯講座/, /^圖書館導覽/, /^辦公時間異動/, /^校園講座/]);
  await page.getByText("篩選公告", { exact: true }).click({ timeout: 3000 });
  await page.getByRole("checkbox", { name: "講座" }).check();
  await expect(rows).toHaveText([/^職涯講座/, /^圖書館導覽/, /^校園講座/]);
  await page.getByRole("checkbox", { name: "獎助學金" }).check();
  await expect(rows).toHaveText([/^助學金申請/, /^職涯講座/, /^圖書館導覽/, /^校園講座/]);
  await page.getByRole("checkbox", { name: "學務處" }).check();
  await page.getByRole("checkbox", { name: "教務處" }).check();
  await expect(rows).toHaveText([/^助學金申請/, /^職涯講座/]);
  await page.getByRole("checkbox", { name: "講座" }).uncheck();
  await page.getByRole("checkbox", { name: "獎助學金" }).uncheck();
  await expect(rows).toHaveText([/^助學金申請/, /^職涯講座/, /^辦公時間異動/]);
});

test("公告篩選無結果時仍可載入更多，並可一次清除所有篩選", async ({ page, backendHandler }) => {
  backendHandler.respond = (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const nextPage = {
      items: [{ id: 10, title: "圖書借閱須知", title_clean: null, canonical_org: "library", content_tags: [],
        posted_at: null, summary: null }],
      next_cursor: null,
    };
    let data;
    if (url.pathname === "/v4/bulletins/taxonomy") data = taxonomy;
    if (url.pathname === "/v4/bulletins") {
      data = url.searchParams.has("cursor") ? nextPage : { ...firstPage, next_cursor: 11 };
    }
    response.writeHead(data ? 200 : 404, { "Content-Type": "application/json" }).end(JSON.stringify(data));
  };

  await page.getByRole("button", { name: "公告", exact: true }).click();
  await page.getByText("篩選公告", { exact: true }).click();
  const library = page.getByRole("checkbox", { name: "圖書館" });
  const scholarship = page.getByRole("checkbox", { name: "獎助學金" });
  await library.check();
  await scholarship.check();
  await expect(page.getByText("已載入的公告中，沒有符合篩選條件的公告。", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "載入更多" }).click();
  await expect(page.getByText("沒有符合條件的公告", { exact: true })).toBeVisible();
  const list = page.getByRole("region", { name: "公告", exact: true });
  const rows = list.getByRole("list").getByRole("button");
  await expect(rows).toHaveCount(0);

  await page.getByRole("button", { name: "清除所有篩選" }).click();
  await expect(library).not.toBeChecked();
  await expect(scholarship).not.toBeChecked();
  await expect(rows).toHaveText([/^助學金申請/, /^職涯講座/, /^圖書館導覽/, /^辦公時間異動/, /^校園講座/, /^圖書借閱須知/]);
});

test("篩選選項載入失敗時仍可瀏覽公告並重試", async ({ page, backendHandler }) => {
  let taxonomyAvailable = false;
  backendHandler.respond = (request, response) => {
    const path = request.url?.split("?")[0];
    if (path === "/v4/bulletins/taxonomy" && !taxonomyAvailable) {
      response.writeHead(503).end();
      return;
    }
    const data = path === "/v4/bulletins" ? firstPage : path === "/v4/bulletins/taxonomy" ? taxonomy : null;
    response.writeHead(data ? 200 : 404, { "Content-Type": "application/json" }).end(JSON.stringify(data));
  };

  await page.getByRole("button", { name: "公告", exact: true }).click();
  await page.getByText("篩選公告", { exact: true }).click();
  const error = page.getByText("無法載入公告篩選選項。");
  await expect(error).toBeVisible();
  await expect(page.getByRole("button", { name: /助學金申請/ })).toBeVisible();
  taxonomyAvailable = true;
  await page.getByRole("button", { name: "重試載入篩選選項" }).click({ timeout: 3000 });
  await expect(page.getByRole("checkbox", { name: "獎助學金" })).toBeVisible();
  await expect(error).toHaveCount(0);
});
