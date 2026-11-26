import { once } from "node:events";
import { createServer, type RequestListener } from "node:http";
import { expect, test, withDesktop } from "./fixtures/electron";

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
const olderBulletin = { ...bulletin, id: 104, title: "選課日程" };

async function withBulletinBackend(respond: RequestListener, run: (endpoints: {
  backend: string;
  school: string;
}) => Promise<void>) {
  await using backend = createServer(respond);
  await once(backend.listen(0, "127.0.0.1"), "listening");
  const address = backend.address();
  if (!address || typeof address === "string") throw new Error("Missing test server address");
  const origin = `http://127.0.0.1:${address.port}`;
  const endpoints = { backend: origin, school: origin };
  await run(endpoints);
  return endpoints;
}

// eslint-disable-next-line no-empty-pattern
test("關閉伺服器後重開仍可查看上次載入的公告列表", async ({}, testInfo) => {
  const endpoints = await withBulletinBackend((request, response) => {
    const query = new URLSearchParams(request.url?.split("?")[1]);
    const result = query.has("cursor")
      ? { items: [olderBulletin], next_cursor: null }
      : { items: [bulletin], next_cursor: bulletin.id };
    response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(result));
  }, async (endpoints) => {
    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      await page.getByRole("button", { name: "公告", exact: true }).click();
      await expect(page.getByRole("button", { name: /生活助學金申請/ })).toBeVisible();
      await page.getByRole("button", { name: "載入更多" }).click();
      await expect(page.getByRole("button", { name: /選課日程/ })).toBeVisible();
    }, testInfo, endpoints);
  });

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await page.getByRole("button", { name: "公告", exact: true }).click();
    const list = page.getByRole("region", { name: "公告列表" });
    await expect(list.getByRole("alert")).toHaveText("無法載入公告列表。");
    await expect(list.getByRole("button", { name: /生活助學金申請/ })).toBeVisible();
    await expect(list.getByRole("button", { name: /選課日程/ })).toBeVisible();
  }, testInfo, endpoints);
});
