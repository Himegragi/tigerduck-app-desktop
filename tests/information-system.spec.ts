import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/network";
import { fakeSchoolLogin, withFakeTigerDuckLogin } from "./fixtures/school-login";
import { signInToSchool } from "./fixtures/sign-in";

const portalTest = test.extend({
  desktopOptions: async ({ desktopOptions }, use) => {
    await use({ ...desktopOptions, testKeystore: "available" });
  },
});

portalTest.use({ systemLanguages: ["zh-TW"] });

portalTest.beforeEach(({ backendHandler }) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
});

// The same #service and service-N blocks as Mac's PortalPages.full, with groups shuffled
// so the directory must use the Mac category order even if the school changes its markup order.
const portalPage = `<html><head><title>Student</title></head><body>
  <nav><a href="/logout">Logout</a></nav>
  <div id="service">
    <div id="commonly-used-service"><ul><li><a href="/shortcut">常用連結</a></li></ul></div>
    <div id="service-6" class="service-block"><ul><li><a href="https://software.ntust.edu.tw/">授權軟體</a></li></ul></div>
    <div id="service-2" class="service-block"><ul><li><a href="/student/record">學籍資料</a></li></ul></div>
    <div id="service-1" class="service-block"><ul><li><a href="https://courseselection.ntust.edu.tw/">選課系統</a></li></ul></div>
    <div id="service-3" class="service-block"><ul><li><a href="https://dorm.ntust.edu.tw/apply">宿舍申請</a></li></ul></div>
    <div id="service-4" class="service-block"><ul><li><a href="https://scholarship.ntust.edu.tw/">獎助學金</a></li></ul></div>
    <div id="service-5" class="service-block"><ul><li><a href="https://oia.ntust.edu.tw/exchange">交換生選課</a></li></ul></div>
  </div>
</body></html>`;

async function openSchoolSystem(page: Page) {
  await expect(await signInToSchool(page)).toHaveCount(0);
  await page.getByRole("navigation").getByRole("button", { name: "更多", exact: true }).click();
  const feature = page.getByRole("region", { name: "學業" }).getByRole("button", { name: "校務系統", exact: true });
  await expect(feature).toBeVisible();
  await feature.click();
}

portalTest("More opens the school system in Mac category order after NTUST SSO", async ({ page, desktop, schoolHandler }) => {
  schoolHandler.respond = fakeSchoolLogin({ portalPage });
  await desktop.evaluate(({ shell }) => {
    shell.openExternal = async (url) => { Reflect.set(shell, "openedPortalLink", url); };
  });

  await openSchoolSystem(page);
  await expect(page.getByRole("heading", { level: 1, name: "校務系統" })).toBeVisible();
  await expect(page.getByRole("main").getByRole("heading", { level: 2 })).toHaveText([
    "課程資訊", "個人資訊", "生活資訊", "助學資訊", "活動資訊", "校園資訊",
  ]);
  for (const [category, name] of [
    ["課程資訊", "選課系統"], ["個人資訊", "學籍資料"], ["生活資訊", "宿舍申請"],
    ["助學資訊", "獎助學金"], ["活動資訊", "交換生選課"], ["校園資訊", "授權軟體"],
  ]) {
    await expect(page.getByRole("region", { name: category }).getByRole("button", { name })).toBeVisible();
  }
  await expect(page.getByText("常用連結")).toHaveCount(0);
  await page.getByRole("button", { name: "學籍資料" }).click();
  await expect.poll(() => desktop.evaluate(({ shell }) => Reflect.get(shell, "openedPortalLink")))
    .toBe("https://i.ntust.edu.tw/student/record");
});

portalTest("an expired student page without the service block signs in again", async ({ page, schoolHandler }) => {
  const school = fakeSchoolLogin({ portalPage });
  let firstRead = true;
  schoolHandler.respond = (request, response) => {
    if (request.url === "/student" && firstRead) {
      firstRead = false;
      return response.end("<html><body>Session expired</body></html>");
    }
    return school(request, response);
  };

  await openSchoolSystem(page);
  await expect(page.getByRole("button", { name: "學籍資料" })).toBeVisible();
});

portalTest("portal sign-in refuses a redirect to an unlisted NTUST origin", async ({ page, schoolHandler }) => {
  const school = fakeSchoolLogin({ portalPage });
  let unlistedRequests = 0;
  schoolHandler.respond = (request, response) => {
    if (request.method === "POST" && request.url === "/account/login?service=portal") {
      request.resume();
      return response.writeHead(302, { location: "https://unlisted.ntust.edu.tw/unlisted-portal" }).end();
    }
    if (request.url === "/unlisted-portal") {
      unlistedRequests += 1;
      return response.writeHead(404).end();
    }
    return school(request, response);
  };

  await openSchoolSystem(page);
  await expect(page.getByRole("alert")).toHaveText("無法載入資訊系統");
  expect(unlistedRequests).toBe(0);
});
