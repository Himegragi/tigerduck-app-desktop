import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/network";
import { fakeSchoolLogin, fakeStudentId, withFakeTigerDuckLogin } from "./fixtures/school-login";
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
    <div id="service-6" class="service-block"><ul>
      <li><a href="https://www.cc.ntust.edu.tw/p/412-1050-8352.php">授權軟體</a></li>
      <li><a href="https://software.ntust.edu.tw/">軟體下載</a></li>
    </ul></div>
    <div id="service-2" class="service-block"><ul><li><a href="/student/record">學籍資料</a></li></ul></div>
    <div id="service-1" class="service-block"><ul><li><a href="https://courseselection.ntust.edu.tw/">選課系統</a></li></ul></div>
    <div id="service-3" class="service-block"><ul><li><a href="https://dorm.ntust.edu.tw/apply">宿舍申請</a></li></ul></div>
    <div id="service-4" class="service-block"><ul><li><a href="https://scholarship.ntust.edu.tw/">獎助學金</a></li></ul></div>
    <div id="service-5" class="service-block"><ul><li><a href="http://ae.ntust.edu.tw/exchange">交換生選課</a></li></ul></div>
  </div>
</body></html>`;

async function openSchoolSystem(page: Page) {
  await expect(await signInToSchool(page)).toHaveCount(0);
  await page.getByRole("navigation").getByRole("button", { name: "更多", exact: true }).click();
  const feature = page.getByRole("region", { name: "學業" }).getByRole("button", { name: "校務系統", exact: true });
  await expect(feature).toBeVisible();
  await feature.click();
}

portalTest("More displays a read-only school directory in Mac category order after NTUST SSO", async ({ page, schoolHandler }) => {
  schoolHandler.respond = fakeSchoolLogin({ portalPage });

  await openSchoolSystem(page);
  await expect(page.getByRole("heading", { level: 1, name: "校務系統" })).toBeVisible();
  await expect(page.getByRole("main").getByRole("heading", { level: 2 })).toHaveText([
    "課程資訊", "個人資訊", "生活資訊", "助學資訊", "活動資訊", "校園資訊",
  ]);
  for (const [category, name] of [
    ["課程資訊", "選課系統"], ["個人資訊", "學籍資料"], ["生活資訊", "宿舍申請"],
    ["助學資訊", "獎助學金"], ["活動資訊", "交換生選課"], ["校園資訊", "授權軟體"],
  ]) {
    const section = page.getByRole("region", { name: category });
    await expect(section.getByRole("listitem").filter({ hasText: name })).toBeVisible();
    await expect(section.getByRole("button")).toHaveCount(0);
    await expect(section.getByRole("link")).toHaveCount(0);
    await expect(section.getByRole("img")).toHaveCount(0);
  }
  await expect(page.getByText("常用連結")).toHaveCount(0);
  const groups = await page.evaluate(() => window.tigerDuck.getInformationSystem("zh"));
  expect(groups.flatMap(({ links }) => links)).toEqual(expect.arrayContaining([
    { name: "學籍資料", url: "https://i.ntust.edu.tw/student/record" },
    { name: "交換生選課", url: "https://ae.ntust.edu.tw/exchange" },
    { name: "授權軟體", url: "https://www.cc.ntust.edu.tw/p/412-1050-8352.php" },
  ]));
  expect(await page.evaluate(() => "openInformationSystemLink" in window.tigerDuck)).toBe(false);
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
  await expect(page.getByText("學籍資料", { exact: true })).toBeVisible();
});

portalTest("an empty directory triggers one school sign-in and then displays the recovered directory", async ({ page, schoolHandler }) => {
  const school = fakeSchoolLogin({ portalPage });
  let studentReads = 0;
  schoolHandler.respond = (request, response) => {
    if (request.url === "/student" && ++studentReads === 1) {
      return response.end('<div id="service"></div>');
    }
    return school(request, response);
  };

  await openSchoolSystem(page);
  await expect(page.getByText("學籍資料", { exact: true })).toBeVisible();
  expect(studentReads).toBe(5);
});

portalTest("portal sign-in fetches a fresh form when an old SSO session is present", async ({ page, schoolHandler }) => {
  const school = fakeSchoolLogin({ portalPage });
  const events: string[] = [];
  schoolHandler.respond = async (request, response) => {
    const url = new URL(request.url ?? "/", "https://ssoam2.ntust.edu.tw");
    if (request.headers["x-tigerduck-test-school-origin"] === "https://ssoam2.ntust.edu.tw" && url.pathname === "/account/login") {
      const cookies = (request.headers.cookie ?? "").split("; ");
      const returnUrl = url.searchParams.get("ReturnUrl");
      if (request.method === "GET" && returnUrl) {
        if (cookies.includes("sso-session=yes") || cookies.includes("antiforgery=yes")) {
          events.push("stale form");
          response.setHeader("Set-Cookie", "portal-old-form=yes; Path=/account; Secure; HttpOnly");
          return response.end(`<form id="loginForm" action="/account/login">
            <input name="__RequestVerificationToken" value="old-token">
            <input name="ReturnUrl" value="${returnUrl.replaceAll("&", "&amp;")}">
            <input name="Username"><input name="Password" type="password">
          </form>`);
        }
        events.push("fresh form");
      }
      if (request.method === "POST" && !url.search) {
        if (cookies.includes("portal-old-form=yes")) {
          const chunks: Buffer[] = [];
          for await (const chunk of request) chunks.push(chunk);
          const fields = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
          events.push(`rejected token: ${fields.get("__RequestVerificationToken")}`);
          return response.writeHead(400).end();
        }
        events.push("fresh form submitted");
      }
    }
    return school(request, response);
  };

  await expect(await signInToSchool(page)).toHaveCount(0);
  const readDirectory = () => page.evaluate(() => window.tigerDuck.getInformationSystem("zh"));
  const recovered = await readDirectory().catch(() => null);
  expect(events).toEqual(["stale form", "stale form", "fresh form", "fresh form submitted"]);
  expect(recovered).toHaveLength(6);
  expect(await readDirectory()).toEqual(recovered);
  expect(events).toHaveLength(4);
});

portalTest("an invalid directory still unreadable after school sign-in displays an error and keeps the account", async ({ page, schoolHandler }) => {
  const school = fakeSchoolLogin({
    portalPage: '<div id="service"><div id="service-1"><a href="javascript:void(0)">Invalid</a></div></div>',
  });
  let studentReads = 0;
  schoolHandler.respond = (request, response) => {
    if (request.url === "/student") studentReads += 1;
    return school(request, response);
  };

  await openSchoolSystem(page);
  await expect(page.getByRole("alert")).toBeVisible();
  expect(studentReads).toBe(5);
  await expect(page.getByText("未搜尋到任何服務")).toHaveCount(0);
  await expect(page.getByRole("main").getByRole("button", { name: "重試" })).toHaveCount(0);
  expect(await page.evaluate(() => window.tigerDuck.getSchoolStudentId())).toBe(fakeStudentId);
});

portalTest("accepts a redirected student page on the portal origin and resolves its relative links there", async ({ page, schoolHandler }) => {
  const school = fakeSchoolLogin({ portalPage });
  schoolHandler.respond = (request, response) => {
    if (request.headers.cookie === "portal-session=yes") {
      if (request.url === "/student") return response.writeHead(302, { location: "/current/student" }).end();
      if (request.url === "/current/student") return response.end(portalPage.replace("/student/record", "record"));
    }
    return school(request, response);
  };

  await openSchoolSystem(page);
  await expect(page.getByRole("listitem").filter({ hasText: "學籍資料" })).toBeVisible();
  const groups = await page.evaluate(() => window.tigerDuck.getInformationSystem("zh"));
  expect(groups.find(({ category }) => category === "service-2")?.links).toEqual([
    { name: "學籍資料", url: "https://i.ntust.edu.tw/current/record" },
  ]);
});

portalTest("an SSO bridge landing does not count as a login when the SSO probe fails", async ({ page, schoolHandler }) => {
  const school = fakeSchoolLogin({ portalPage });
  let probes = 0;
  schoolHandler.respond = (request, response) => {
    if (request.url === "/" && request.headers["x-tigerduck-test-school-origin"] === "https://ssoam2.ntust.edu.tw" &&
        request.headers.cookie?.includes("sso-session=portal")) {
      probes += 1;
      return response.writeHead(302, { location: "/account/login?ReturnUrl=%2F" }).end();
    }
    return school(request, response);
  };

  await openSchoolSystem(page);
  await expect(page.getByRole("alert")).toBeVisible();
  expect(probes).toBe(1);
  await expect(page.getByText("學籍資料", { exact: true })).toHaveCount(0);
});

portalTest("portal sign-in refuses a redirect to an unlisted NTUST origin", async ({ page, schoolHandler }) => {
  const school = fakeSchoolLogin({ portalPage });
  let unlistedRequests = 0;
  schoolHandler.respond = (request, response) => {
    if (request.method === "POST" && request.url === "/account/login" &&
        request.headers.cookie?.includes("portal-antiforgery=yes")) {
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
  await expect(page.getByRole("alert")).toBeVisible();
  expect(unlistedRequests).toBe(0);
});
