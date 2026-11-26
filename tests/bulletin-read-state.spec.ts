import { expect, test } from "./fixtures/network";

const metadata = { title_clean: null, canonical_org: "student_affairs", posted_at: null, summary: null };
const grant = { ...metadata, id: 105, title: "生活助學金申請" };
const courses = { ...metadata, id: 104, title: "選課日程" };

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
