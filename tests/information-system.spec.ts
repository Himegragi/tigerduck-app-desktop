import type { ElectronApplication, Page, TestInfo } from "@playwright/test";
import { glob } from "node:fs/promises";
import { basename } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { desktopProfilePath, withDesktop } from "./fixtures/electron";
import { advanceMainClock as advanceRetryClock, mainClockWaits } from "./fixtures/main-clock";
import { expect, test } from "./fixtures/network";
import { fakePassword, fakeSchoolLogin, fakeStudentId, withFakeTigerDuckLogin } from "./fixtures/school-login";
import { openSettings, signOutInSettings } from "./fixtures/settings";
import { loginScreen, signInToSchool, skipStartupLogin } from "./fixtures/sign-in";
import { fakeTimetable } from "./fixtures/timetable";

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

async function navigateToSchoolSystem(page: Page) {
  await page.getByRole("navigation").getByRole("button", { name: "更多", exact: true }).click();
  const feature = page.getByRole("region", { name: "學業" }).getByRole("button", { name: "校務系統", exact: true });
  await expect(feature).toBeVisible();
  await feature.click();
}

async function openSchoolSystem(page: Page) {
  await expect(await signInToSchool(page)).toHaveCount(0);
  await navigateToSchoolSystem(page);
}

async function reopenChineseDirectory(page: Page) {
  const main = page.getByRole("main");
  await main.getByRole("button", { name: "返回", exact: true }).click();
  await main.getByRole("button", { name: "校務系統", exact: true }).click();
}

portalTest.describe("without a password vault", () => {
  portalTest.use({
    desktopOptions: async ({ desktopOptions }, use) => {
      await use({ ...desktopOptions, testKeystore: "unavailable" });
    },
  });

  for (const { title, forced } of [
    { title: "an expired portal asks for the school password again and reloads the directory", forced: false },
    { title: "manual sign-in after a failed portal refresh replaces even a fresh cached directory", forced: true },
  ]) {
    portalTest(title, async ({ desktop, page, schoolHandler }) => {
      const school = fakeSchoolLogin({ portalPage: portalPage.replace("學籍資料", "學籍資料更新") });
      let expired = false;
      let portalCredentialPosts = 0;
      schoolHandler.respond = (request, response) => {
        const origin = request.headers["x-tigerduck-test-school-origin"];
        if (!expired && origin === "https://i.ntust.edu.tw" && request.url === "/student") {
          return response.end(portalPage);
        }
        if (request.method === "POST" && request.headers.cookie?.includes("portal-antiforgery=yes")) {
          portalCredentialPosts += 1;
        }
        return school(request, response);
      };

      await openSchoolSystem(page);
      const cachedRecord = page.getByRole("button", { name: "學籍資料", exact: true });
      await expect(cachedRecord).toBeVisible();

      expired = true;
      if (forced) {
        await page.keyboard.press("Control+r");
      } else {
        await advanceMainClock(desktop, 25);
        await reopenChineseDirectory(page);
      }
      const prompt = page.getByRole("main").getByRole("alert").filter({ hasText: "登入階段已過期" });
      await expect(prompt).toBeVisible();
      await expect(cachedRecord).toBeVisible();
      expect(portalCredentialPosts).toBe(0);

      await prompt.getByRole("button", { name: "重新登入", exact: true }).click();
      const login = await loginScreen(page);
      await expect(login.getByLabel("學號", { exact: true })).toHaveValue(fakeStudentId);
      await expect(login.getByLabel("密碼", { exact: true })).toHaveValue("");
      await expect(await signInToSchool(page)).toHaveCount(0);

      await expect(page.getByRole("button", { name: "學籍資料更新", exact: true })).toBeVisible();
      await expect(prompt).toHaveCount(0);
      expect(portalCredentialPosts).toBe(1);
    });
  }

  portalTest("an unreadable portal page still shows the load failure", async ({ page, schoolHandler }) => {
    const school = fakeSchoolLogin({ portalPage });
    schoolHandler.respond = (request, response) => {
      if (request.headers["x-tigerduck-test-school-origin"] === "https://i.ntust.edu.tw" && request.url === "/student") {
        return response.end('<div id="service"></div>');
      }
      return school(request, response);
    };

    await openSchoolSystem(page);
    await expect(page.getByRole("alert")).toHaveText("伺服器回應無效");
    await expect(page.getByRole("button", { name: "重新登入", exact: true })).toHaveCount(0);
  });
});

portalTest("reopening the directory displays the fresh list without a portal request", async ({ page, schoolHandler }) => {
  let portalRequests = 0;
  const school = fakeSchoolLogin({ portalPage });
  schoolHandler.respond = (request, response) => {
    if (request.headers["x-tigerduck-test-school-origin"] === "https://i.ntust.edu.tw") portalRequests += 1;
    return school(request, response);
  };

  await openSchoolSystem(page);
  await expect(page.getByText("學籍資料", { exact: true })).toBeVisible();
  expect(portalRequests).toBeGreaterThan(0);
  const initialRequests = portalRequests;

  await reopenChineseDirectory(page);
  await expect(page.getByText("學籍資料", { exact: true })).toBeVisible();
  expect(portalRequests).toBe(initialRequests);
});

portalTest("reopening the directory shows the saved read before any school refresh", async ({ desktop, page, schoolHandler }) => {
  const school = fakeSchoolLogin({ portalPage });
  const release = Promise.withResolvers<void>();
  let reads = 0;
  let holdRefresh = false;
  schoolHandler.respond = async (request, response) => {
    if (request.headers["x-tigerduck-test-school-origin"] === "https://i.ntust.edu.tw" && request.url === "/student") {
      reads += 1;
      if (holdRefresh) {
        await release.promise;
        return response.end(portalPage.replace("學籍資料", "學籍資料更新"));
      }
    }
    return school(request, response);
  };

  await page.clock.install();
  await openSchoolSystem(page);
  const main = page.getByRole("main");
  const record = main.getByRole("button", { name: "學籍資料", exact: true });
  const dot = main.getByRole("button", { name: "同步狀態", exact: true });
  const details = page.getByRole("group", { name: "同步狀態" });
  const refresh = main.getByRole("button", { name: "重新整理", exact: true });
  await expect(record).toBeVisible();
  await expect(refresh).toBeEnabled();
  const initialReads = reads;
  await page.clock.fastForward(150_000);

  await main.getByRole("button", { name: "返回", exact: true }).click();
  // Record even a brief syncing announcement before Playwright can query the reopened toolbar.
  const activity = await main.evaluateHandle((element) => {
    const selector = 'button[aria-label="同步狀態"]';
    const descriptions: string[] = [];
    const observer = new MutationObserver(mutations => {
      for (const mutation of mutations) {
        if (mutation.target instanceof Element && mutation.target.matches(selector) && mutation.oldValue) {
          descriptions.push(mutation.oldValue);
        }
      }
      const description = element.querySelector(selector)?.getAttribute("aria-description");
      if (description) descriptions.push(description);
    });
    observer.observe(element, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-description"], attributeOldValue: true });
    return { descriptions, observer };
  });
  await main.getByRole("button", { name: "校務系統", exact: true }).click();
  await expect(record).toBeVisible();
  await expect(refresh).toBeEnabled();
  const descriptions = await activity.evaluate(({ descriptions, observer }) => {
    observer.disconnect();
    return descriptions.slice();
  });
  expect(descriptions).toContain("正常");
  expect(descriptions.join("\n")).not.toContain("同步中");
  expect(reads).toBe(initialReads);
  await dot.click();
  await expect(details.getByText("2 分鐘前", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");

  await advanceMainClock(desktop, 25);
  holdRefresh = true;
  try {
    await reopenChineseDirectory(page);
    await expect.poll(() => reads).toBe(initialReads + 1);
    await expect(record).toBeVisible();
    await expect(dot).toHaveAccessibleDescription(/同步中….*正常/);
    await dot.click();
    await expect(details.getByText("2 分鐘前", { exact: true })).toBeVisible();
  } finally {
    release.resolve();
  }
  await expect(main.getByRole("button", { name: "學籍資料更新", exact: true })).toBeVisible();
  await expect(dot).toHaveAccessibleDescription("正常");
});

portalTest("Ctrl+R refreshes the school directory even with a fresh cached list", async ({ page, schoolHandler }) => {
  const school = fakeSchoolLogin({ portalPage });
  let directory = portalPage;
  schoolHandler.respond = (request, response) => {
    if (request.url === "/student" && request.headers.cookie === "portal-session=yes") {
      return response.setHeader("Content-Type", "text/html; charset=utf-8").end(directory);
    }
    return school(request, response);
  };

  await openSchoolSystem(page);
  await expect(page.getByRole("button", { name: "學籍資料", exact: true })).toBeVisible();
  directory = portalPage.replace("學籍資料", "學籍資料更新");

  await page.keyboard.press("Control+r");
  await expect(page.getByRole("button", { name: "學籍資料更新", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "學籍資料", exact: true })).toHaveCount(0);
  directory = portalPage;
  await reopenChineseDirectory(page);
  await expect(page.getByRole("button", { name: "學籍資料更新", exact: true })).toBeVisible();
});

portalTest("Ctrl+R refreshes only the visible academic page", async ({ page, schoolHandler }) => {
  const transcriptPath = "/StuScoreQueryServ/StuScoreQuery/DisplayAll";
  const portal = "https://i.ntust.edu.tw";
  const school = fakeSchoolLogin({ portalPage });
  let scoreReads = 0;
  let portalReads = 0;
  let refreshedDirectory = false;
  schoolHandler.respond = (request, response) => {
    if (request.url === transcriptPath) {
      scoreReads += 1;
      return response.end(`<div class="box"><div class="box-header"><h2>歷年學業成績列表</h2></div>
        <table><tr><td>#</td><td>學期</td><td>課號</td><td>課名</td><td>學分</td>
          <td>成績</td><td>備註</td><td>向度</td><td>遠距</td></tr>
          <tr><td>1</td><td>1142</td><td>CS101</td><td>Course</td><td>3</td><td>${scoreReads === 1 ? "A" : "B"}</td>
            <td></td><td></td><td>否</td></tr></table></div>`);
    }
    if (request.headers["x-tigerduck-test-school-origin"] === portal && request.headers.cookie === "portal-session=yes" &&
        request.url === "/student") {
      portalReads += 1;
      return response.end(portalPage.replace("學籍資料", !refreshedDirectory ? "學籍資料" : "學籍資料更新"));
    }
    return school(request, response);
  };

  await openSchoolSystem(page);
  await expect(page.getByRole("button", { name: "學籍資料", exact: true })).toBeVisible();
  const initialPortalReads = portalReads;
  await page.getByRole("main").getByRole("button", { name: "返回", exact: true }).click();
  await page.getByRole("region", { name: "學業" }).getByRole("button", { name: "歷年成績", exact: true }).click();
  await expect(page.getByRole("cell", { name: "A", exact: true })).toBeVisible();
  await page.keyboard.press("Control+r");
  await expect(page.getByRole("cell", { name: "B", exact: true })).toBeVisible();
  expect(portalReads).toBe(initialPortalReads);
  expect(scoreReads).toBe(2);

  await reopenChineseDirectory(page);
  await expect(page.getByRole("button", { name: "學籍資料", exact: true })).toBeVisible();
  refreshedDirectory = true;
  await page.keyboard.press("Control+r");
  await expect(page.getByRole("button", { name: "學籍資料更新", exact: true })).toBeVisible();
  expect(portalReads).toBe(initialPortalReads + 1);
  expect(scoreReads).toBe(2);
});


portalTest("the school directory Refresh button is disabled and shows progress until the portal responds", async ({ page, schoolHandler }) => {
  const school = fakeSchoolLogin({ portalPage });
  const release = Promise.withResolvers<void>();
  let holdRefresh = false;
  let refreshRequests = 0;
  schoolHandler.respond = async (request, response) => {
    if (holdRefresh && request.url === "/student" && request.headers.cookie === "portal-session=yes") {
      refreshRequests++;
      await release.promise;
      return response.setHeader("Content-Type", "text/html; charset=utf-8")
        .end(portalPage.replace("學籍資料", "更新的學籍資料"));
    }
    return school(request, response);
  };

  await openSchoolSystem(page);
  const oldRecord = page.getByRole("button", { name: "學籍資料", exact: true });
  await expect(oldRecord).toBeVisible();
  const refresh = page.getByRole("main").getByRole("button", { name: "重新整理", exact: true });
  await expect(refresh).toBeEnabled();
  const dot = page.getByRole("main").getByRole("button", { name: "同步狀態", exact: true });
  await expect(dot).toHaveAccessibleDescription("正常");
  holdRefresh = true;
  try {
    await refresh.click();
    await expect.poll(() => refreshRequests).toBe(1);
    await expect(refresh).toBeDisabled();
    await expect(dot).toHaveAccessibleDescription(/同步中…/);
    await dot.click();
    const details = page.getByRole("group", { name: "同步狀態" });
    await expect(details.getByText("同步中…", { exact: true })).toBeVisible();
    await expect(details.getByText("校務系統", { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(oldRecord).toBeVisible();
    await page.keyboard.press("Control+r");
  } finally {
    release.resolve();
  }
  await expect(page.getByRole("button", { name: "更新的學籍資料", exact: true })).toBeVisible();
  await expect(refresh).toBeEnabled();
  await expect(dot).toHaveAccessibleDescription("正常");
  expect(refreshRequests).toBe(1);
});

portalTest("the directory status keeps the last successful read time across a failed refresh", async ({ page, schoolHandler }) => {
  const school = fakeSchoolLogin({ portalPage });
  let reachable = true;
  schoolHandler.respond = (request, response) => {
    if (!reachable && request.headers["x-tigerduck-test-school-origin"] === "https://i.ntust.edu.tw") {
      return response.destroy();
    }
    return school(request, response);
  };

  await page.clock.install();
  await openSchoolSystem(page);
  const record = page.getByRole("button", { name: "學籍資料", exact: true });
  await expect(record).toBeVisible();
  await page.clock.fastForward(150_000);
  await reopenChineseDirectory(page);
  await expect(record).toBeVisible();

  const dot = page.getByRole("main").getByRole("button", { name: "同步狀態", exact: true });
  const details = page.getByRole("group", { name: "同步狀態" });
  await dot.click();
  await expect(details.getByText("上次更新", { exact: true })).toBeVisible();
  await expect(details.getByText("2 分鐘前", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");

  reachable = false;
  await page.getByRole("main").getByRole("button", { name: "重新整理", exact: true }).click();
  await expect(dot).toHaveAccessibleDescription("失敗", { timeout: 12_000 });
  await expect(record).toBeVisible();
  await dot.click();
  await expect(details.getByText("失敗", { exact: true })).toBeVisible();
  await expect(details.getByText("2 分鐘前", { exact: true })).toBeVisible();
});

portalTest("the directory expires 24 hours after the successful read across app restarts", async ({
  desktop, desktopOptions, page, schoolHandler,
}, testInfo) => {
  let portalRequests = 0;
  let school = fakeSchoolLogin({ portalPage });
  schoolHandler.respond = (request, response) => {
    if (request.headers["x-tigerduck-test-school-origin"] === "https://i.ntust.edu.tw") portalRequests += 1;
    return school(request, response);
  };
  await openSchoolSystem(page);
  await expect(page.getByText("學籍資料", { exact: true })).toBeVisible();
  const initialRequests = portalRequests;
  await desktop.close();

  school = fakeSchoolLogin({ portalPage: portalPage.replace("學籍資料", "學籍資料更新") });
  await withDesktop(async restarted => {
    const reopened = await restarted.firstWindow();
    await advanceMainClock(restarted, 23);
    await navigateToSchoolSystem(reopened);
    await expect(reopened.getByText("學籍資料", { exact: true })).toBeVisible();
    expect(portalRequests).toBe(initialRequests);

    await advanceMainClock(restarted, 25);
    await reopenChineseDirectory(reopened);
    await expect(reopened.getByText("學籍資料更新", { exact: true })).toBeVisible();
    const updatedRequests = portalRequests;
    expect(updatedRequests).toBeGreaterThan(initialRequests);

    await reopenChineseDirectory(reopened);
    await expect(reopened.getByText("學籍資料更新", { exact: true })).toBeVisible();
    expect(portalRequests).toBe(updatedRequests);
  }, testInfo, desktopOptions);
});

async function advanceMainClock(desktop: ElectronApplication, hours: number) {
  await desktop.evaluate((_electron, time) => { Date.now = () => time; }, Date.now() + hours * 60 * 60 * 1_000);
}

portalTest("the signed-out school directory offers sign-in and loads services after login", async ({ desktop, page, schoolHandler }) => {
  await desktop.evaluate(({ shell }) => {
    shell.openExternal = async () => { throw new Error("School sign-in should stay in the app"); };
  });
  const school = fakeSchoolLogin({ portalPage });
  const portalRequests: string[] = [];
  schoolHandler.respond = (request, response) => {
    if (request.headers["x-tigerduck-test-school-origin"] === "https://i.ntust.edu.tw") {
      portalRequests.push(request.url ?? "/");
    }
    return school(request, response);
  };

  await skipStartupLogin(page);
  await navigateToSchoolSystem(page);
  const directory = page.getByRole("main", { name: "校務系統" });
  await expect(directory.getByRole("heading", { name: "尚未登入", exact: true })).toBeVisible();
  await expect(directory.getByText("請先登入以使用這項功能", { exact: true })).toBeVisible();
  expect(portalRequests).toEqual([]);

  await directory.getByRole("button", { name: "登入", exact: true }).click();
  await expect(await loginScreen(page)).toBeVisible();
  expect(portalRequests).toEqual([]);

  await expect(await signInToSchool(page)).toHaveCount(0);
  await expect(directory.getByRole("region", { name: "課程資訊" }).getByText("選課系統", { exact: true })).toBeVisible();
});

portalTest("opening a school service hands only its URL to the default browser", async ({ desktop, page, schoolHandler }) => {
  const school = fakeSchoolLogin({ portalPage });
  let serviceRequests = 0;
  let credentialPosts = 0;
  schoolHandler.respond = (request, response) => {
    if (request.url?.startsWith("/student/record")) serviceRequests += 1;
    if (request.method === "POST" && request.headers["x-tigerduck-test-school-origin"] === "https://ssoam2.ntust.edu.tw") {
      credentialPosts += 1;
    }
    return school(request, response);
  };
  await desktop.evaluate(({ shell }) => {
    const opened: Parameters<typeof shell.openExternal>[] = [];
    Reflect.set(shell, "testOpenedServices", opened);
    shell.openExternal = async (...args) => { opened.push(args); };
  });

  await openSchoolSystem(page);
  const record = page.getByRole("region", { name: "個人資訊" }).getByText("學籍資料", { exact: true });
  await expect(record).toBeVisible();
  const directoryUrl = page.url();
  const windows = desktop.windows().length;
  const postsBeforeClick = credentialPosts;

  await record.click();

  await expect.poll(() => desktop.evaluate(({ shell }) => Reflect.get(shell, "testOpenedServices")))
    .toEqual([["https://i.ntust.edu.tw/student/record"]]);
  await expect(record).toBeVisible();
  expect(page.url()).toBe(directoryUrl);
  expect(desktop.windows()).toHaveLength(windows);
  expect(serviceRequests).toBe(0);
  expect(credentialPosts).toBe(postsBeforeClick);
});

portalTest("opens a moved service with only its validated hostname changed", async ({ desktop, page, schoolHandler }) => {
  schoolHandler.respond = fakeSchoolLogin({
    portalPage: portalPage.replace(
      "http://ae.ntust.edu.tw/exchange",
      "https://AE.ntust.edu.tw:8443/exchange%20program?lang=en&amp;year=2026#apply",
    ),
  });
  await desktop.evaluate(({ shell }) => {
    shell.openExternal = async url => { Reflect.set(shell, "testOpenedUrl", url); };
  });

  await openSchoolSystem(page);
  await page.getByRole("button", { name: "交換生選課", exact: true }).click();

  await expect.poll(() => desktop.evaluate(({ shell }) => Reflect.get(shell, "testOpenedUrl")))
    .toBe("https://ae.cge.ntust.edu.tw:8443/exchange%20program?lang=en&year=2026#apply");
});

for (const path of ["/p/412-1050-8352.php", "/p/412-1050-8701.php"]) {
  portalTest(`opens the campus software sign-in from ${path}`, async ({ desktop, page, schoolHandler }) => {
    schoolHandler.respond = fakeSchoolLogin({
      portalPage: portalPage.replace(
        "https://www.cc.ntust.edu.tw/p/412-1050-8352.php",
        `https://www.cc.ntust.edu.tw${path}?from=portal#download`,
      ),
    });
    await desktop.evaluate(({ shell }) => {
      shell.openExternal = async url => { Reflect.set(shell, "testOpenedUrl", url); };
    });

    await openSchoolSystem(page);
    await page.getByText("授權軟體", { exact: true }).click();

    await expect.poll(() => desktop.evaluate(({ shell }) => Reflect.get(shell, "testOpenedUrl")))
      .toBe("https://software.ntust.edu.tw/websoftware/login.aspx");
  });
}

portalTest("the desktop API refuses the graduates' leaving form before opening the browser", async ({ desktop, page }) => {
  await desktop.evaluate(({ shell }) => {
    const opened: string[] = [];
    Reflect.set(shell, "testOpenedServices", opened);
    shell.openExternal = async (url) => { opened.push(url); };
  });

  await expect(page.evaluate(() => window.tigerDuck.openInformationSystemLink(
    "https://StuInfoSys.ntust.edu.tw/SAGraduatesServ/SAGraduates",
  ))).rejects.toThrow("Invalid school service URL");
  expect(await desktop.evaluate(({ shell }) => Reflect.get(shell, "testOpenedServices"))).toEqual([]);
});

portalTest("the school directory disables only the Mac app's graduates' leaving form", async ({ desktop, page, schoolHandler }) => {
  const services = [
    ["Graduates' leaving form", "https://StuInfoSys.ntust.edu.tw/SAGraduatesServ/SAGraduates"],
    ["Leaving form start page", "https://stuinfosys.ntust.edu.tw/sagraduatesserv/"],
    ["Official scores", "https://stuinfosys.ntust.edu.tw/StuScoreQueryServ/StuScoreQuery"],
    ["Leaving form on another host", "https://example.ntust.edu.tw/SAGraduatesServ/SAGraduates"],
    ["Leaving form information", "https://stuinfosys.ntust.edu.tw/info/SAGraduatesServ"],
    ["Leaving form guide", "https://stuinfosys.ntust.edu.tw/SAGraduatesServGuide"],
  ] as const;
  schoolHandler.respond = fakeSchoolLogin({
    portalPage: `<div id="service"><div id="service-2">
      ${services.map(([name, url]) => `<a href="${url}">${name}</a>`).join("")}
    </div></div>`,
  });
  await desktop.evaluate(({ shell }) => {
    const opened: string[] = [];
    Reflect.set(shell, "testOpenedServices", opened);
    shell.openExternal = async (url) => { opened.push(url); };
  });

  await openSchoolSystem(page);
  for (const [name] of services.slice(0, 2)) {
    const service = page.getByRole("button", { name, exact: true });
    await expect(service).toBeVisible();
    await expect(service).toBeDisabled();
    await service.click({ force: true });
  }
  const openable = services.slice(2);
  for (const [name] of openable) {
    const service = page.getByRole("button", { name, exact: true });
    await expect(service).toBeEnabled();
    await service.click();
  }
  await expect.poll(() => desktop.evaluate(({ shell }) => Reflect.get(shell, "testOpenedServices")))
    .toEqual(openable.map(([, url]) => url));
});

portalTest("checks final service URLs after rewriting a forced directory refresh", async ({ desktop, page, schoolHandler }) => {
  const original = "https://ae.ntust.edu.tw/SAGraduatesServ/guide";
  const moved = "https://ae.cge.ntust.edu.tw/SAGraduatesServ/guide";
  const blocked = "https://stuinfosys.ntust.edu.tw/SAGraduatesServ/form";
  const school = fakeSchoolLogin({ portalPage });
  let refresh = false;
  schoolHandler.respond = (request, response) => {
    if (refresh && request.url === "/student" && request.headers.cookie === "portal-session=yes") {
      return response.end(`<div id="service"><div id="service-2">
        <a href="${original}">Moved guide</a>
        <a href="${blocked}">Leaving form</a>
        <a href="https://www.cc.ntust.edu.tw/p/412-1050-8352.php">Campus software</a>
      </div></div>`);
    }
    return school(request, response);
  };
  await desktop.evaluate(({ shell }) => {
    const opened: string[] = [];
    Reflect.set(shell, "testOpenedServices", opened);
    shell.openExternal = async url => { opened.push(url); };
  });

  await openSchoolSystem(page);
  await expect(page.getByText("學籍資料", { exact: true })).toBeVisible();
  refresh = true;
  await page.keyboard.press("Control+r");

  const guide = page.getByRole("button", { name: "Moved guide", exact: true });
  await expect(guide).toBeEnabled();
  await expect(page.getByRole("button", { name: "Leaving form", exact: true })).toBeDisabled();
  // The campus badge uses the URL the renderer received, before the IPC opening handler runs.
  await expect(page.getByRole("button", { name: /Campus software/ }).getByRole("img")).toBeVisible();
  await guide.click();
  await expect(page.evaluate(url => window.tigerDuck.openInformationSystemLink(url), blocked))
    .rejects.toThrow("Invalid school service URL");
  await expect.poll(() => desktop.evaluate(({ shell }) => Reflect.get(shell, "testOpenedServices")))
    .toEqual([moved]);

  // A direct API call using the old URL follows the same rewrite and guard.
  await page.evaluate(url => window.tigerDuck.openInformationSystemLink(url), original);
  expect(await desktop.evaluate(({ shell }) => Reflect.get(shell, "testOpenedServices"))).toEqual([moved, moved]);
});


portalTest("More displays the school directory in Mac category order after NTUST SSO", async ({ page, schoolHandler }) => {
  schoolHandler.respond = fakeSchoolLogin({ portalPage });

  await openSchoolSystem(page);
  await expect(page.getByRole("heading", { level: 1, name: "校務系統" })).toBeVisible();
  await expect(page.getByRole("main").getByRole("heading", { level: 2 })).toHaveText([
    "課程資訊", "個人資訊", "生活資訊", "助學資訊", "活動資訊", "校園資訊",
  ]);
  for (const [category, name] of [
    ["課程資訊", "選課系統"], ["個人資訊", "學籍資料"], ["生活資訊", "宿舍申請"],
    ["助學資訊", "獎助學金"], ["活動資訊", "交換生選課"], ["校園資訊", "授權軟體 僅限校內網路"],
  ]) {
    const section = page.getByRole("region", { name: category });
    await expect(section.getByRole("listitem").getByRole("button", { name, exact: true })).toBeVisible();
    await expect(section.getByRole("link")).toHaveCount(0);
  }
  await expect(page.getByText("常用連結")).toHaveCount(0);
  const result = await page.evaluate(() => window.tigerDuck.getInformationSystem("zh"));
  if ("error" in result) throw new Error(result.error);
  expect(result.groups.flatMap(({ links }) => links)).toEqual(expect.arrayContaining([
    { name: "學籍資料", url: "https://i.ntust.edu.tw/student/record" },
    { name: "交換生選課", url: "https://ae.cge.ntust.edu.tw/exchange" },
    { name: "授權軟體", url: "https://software.ntust.edu.tw/websoftware/login.aspx" },
  ]));
});

portalTest("marks campus-only services with the Mac label and help text", async ({ desktop, page, schoolHandler }) => {
  schoolHandler.respond = fakeSchoolLogin({
    portalPage: `<div id="service"><div id="service-6">
      <a href="https://Software.ntust.edu.tw/websoftware/login.aspx">軟體下載</a>
      <a href="https://ccdoc.ntust.edu.tw/docmgsystem/login.aspx">校園文件</a>
      <a href="https://www.cc.ntust.edu.tw/">電算中心</a>
      <a href="https://public.software.ntust.edu.tw/">公開說明</a>
    </div></div>`,
  });
  await desktop.evaluate(({ shell }) => { shell.openExternal = async () => {}; });

  await openSchoolSystem(page);
  const directory = page.getByRole("region", { name: "校園資訊" });
  const campusLabel = "僅限校內網路";
  for (const service of ["軟體下載", "校園文件"]) {
    const row = directory.getByRole("listitem").filter({ hasText: service });
    const marker = row.getByRole("img", { name: campusLabel, exact: true });
    await expect(marker).toBeVisible();
    await expect(marker).toHaveAttribute("title", campusLabel);
  }
  for (const service of ["電算中心", "公開說明"]) {
    const row = directory.getByRole("listitem").filter({ hasText: service });
    await expect(row).toBeVisible();
    await expect(row.getByRole("img")).toHaveCount(0);
  }
});

portalTest("category tags follow Mac order and switch between one category and all services", async ({ desktop, page, schoolHandler }) => {
  schoolHandler.respond = fakeSchoolLogin({ portalPage });
  await desktop.evaluate(({ shell }) => {
    shell.openExternal = async () => { throw new Error("Filtering should stay in the app"); };
  });

  await openSchoolSystem(page);
  const directory = page.getByRole("main");
  const tags = directory.getByRole("group", { name: "全部服務", exact: true }).getByRole("button");
  const headings = directory.getByRole("heading", { level: 2 });
  const categories = ["課程資訊", "個人資訊", "生活資訊", "助學資訊", "活動資訊", "校園資訊"];
  const allServices = directory.getByRole("button", { name: "全部服務", exact: true });
  const resources = directory.getByRole("button", { name: "校園資訊", exact: true });

  await expect(tags).toHaveText(["全部服務", ...categories]);
  await expect(directory.getByRole("group", { name: "全部服務", exact: true })).toHaveCSS("scrollbar-width", "none");
  await expect(allServices).toHaveAttribute("aria-pressed", "true");
  await resources.click();
  await expect(resources).toHaveAttribute("aria-pressed", "true");
  await expect(allServices).toHaveAttribute("aria-pressed", "false");
  await expect(headings).toHaveText(["校園資訊"]);
  await expect(directory.getByRole("listitem")).toHaveText(["授權軟體", "軟體下載"]);

  await resources.click();
  await expect(headings).toHaveText(categories);
  await resources.click();
  await allServices.click();
  await expect(allServices).toHaveAttribute("aria-pressed", "true");
  await expect(headings).toHaveText(categories);
});

portalTest("category tags combine with service-name and localized category-title search", async ({ page, schoolHandler }) => {
  schoolHandler.respond = fakeSchoolLogin({ portalPage });

  await openSchoolSystem(page);
  const directory = page.getByRole("main");
  const search = directory.getByRole("searchbox", { name: "搜尋服務" });
  const results = directory.getByRole("listitem");
  const noMatches = directory.getByRole("status").filter({ has: page.getByRole("heading") });
  const selectTag = (name: string) => directory.getByRole("button", { name, exact: true }).click();

  await selectTag("活動資訊");
  await search.fill("選課");
  await expect(results).toHaveText(["交換生選課"]);

  await search.fill("  校園  ");
  await expect(results).toHaveCount(0);
  await expect(noMatches.getByRole("heading")).toHaveText(/^沒有「 {2}校園 {2}」的結果$/);
  await expect(noMatches.getByText("檢查拼字或嘗試新的搜尋項目。", { exact: true })).toBeVisible();

  await selectTag("校園資訊");
  await expect(search).toHaveValue("  校園  ");
  await expect(results).toHaveText(["授權軟體", "軟體下載"]);
  await expect(noMatches).toHaveCount(0);

  await selectTag("課程資訊");
  await expect(results).toHaveCount(0);
  await selectTag("全部服務");
  await expect(search).toHaveValue("  校園  ");
  await expect(results).toHaveText(["授權軟體", "軟體下載"]);
});

portalTest("service search shows every service when the query matches a localized category title", async ({ page, schoolHandler }) => {
  schoolHandler.respond = fakeSchoolLogin({ portalPage });

  await openSchoolSystem(page);
  const directory = page.getByRole("main");
  await expect(directory.getByRole("heading", { level: 2 })).toHaveCount(6);
  await directory.getByRole("searchbox", { name: "搜尋服務" }).fill("  校園  ");

  await expect(directory.getByRole("heading", { level: 2 })).toHaveText(["校園資訊"]);
  await expect(directory.getByRole("listitem")).toHaveText(["授權軟體", "軟體下載"]);
});

portalTest("service search trims the query, matches names, and restores the directory when cleared", async ({ desktop, page, schoolHandler }) => {
  schoolHandler.respond = fakeSchoolLogin({ portalPage: portalPage.replace("授權軟體", "Résumé Office") });
  await desktop.evaluate(({ shell }) => {
    Reflect.set(shell, "testOpenedUrls", []);
    shell.openExternal = async url => {
      (Reflect.get(shell, "testOpenedUrls") as string[]).push(url);
    };
  });

  await openSchoolSystem(page);
  const directory = page.getByRole("main");
  const search = directory.getByRole("searchbox", { name: "搜尋服務" });
  const headings = directory.getByRole("heading", { level: 2 });
  const rows = directory.getByRole("listitem");
  const categories = ["課程資訊", "個人資訊", "生活資訊", "助學資訊", "活動資訊", "校園資訊"];
  const services = ["選課系統", "學籍資料", "宿舍申請", "獎助學金", "交換生選課", "Résumé Office", "軟體下載"];
  await expect(headings).toHaveText(categories);
  await expect(rows).toHaveText(services);
  await expect(search).toHaveAttribute("placeholder", "搜尋服務");

  await search.fill("  RESUME  ");
  await expect(headings).toHaveText(["校園資訊"]);
  await expect(rows).toHaveText(["Résumé Office"]);

  await search.fill("選課");
  await expect(headings).toHaveText(["課程資訊", "活動資訊"]);
  await expect(rows).toHaveText(["選課系統", "交換生選課"]);

  await search.fill("no matching service");
  await expect(headings).toHaveText(["沒有「no matching service」的結果"]);
  await expect(rows).toHaveCount(0);

  await search.clear();
  await expect(headings).toHaveText(categories);
  await expect(rows).toHaveText(services);
  expect(await desktop.evaluate(({ shell }) => Reflect.get(shell, "testOpenedUrls"))).toEqual([]);
});

portalTest.describe("English interface", () => {
  portalTest.use({ systemLanguages: ["en-US"] });

  portalTest("keeps a separate cached directory for each interface language", async ({ desktop, page, schoolHandler }) => {
    const englishPortalPage = `<div id="service">
      <div id="service-1"><a href="https://courseselection.ntust.edu.tw/">Course Selection System</a></div>
    </div>`;
    let portalRequests = 0;
    const school = fakeSchoolLogin({ portalPage, englishPortalPage });
    schoolHandler.respond = (request, response) => {
      if (request.headers["x-tigerduck-test-school-origin"] === "https://i.ntust.edu.tw") portalRequests += 1;
      return school(request, response);
    };

    await expect(await signInToSchool(page)).toHaveCount(0);
    const sidebar = page.getByRole("navigation");
    await sidebar.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("button", { name: "Information System", exact: true }).click();
    await expect(page.getByRole("listitem").filter({ hasText: "Course Selection System" })).toBeVisible();
    await expect(page.getByText("選課系統", { exact: true })).toHaveCount(0);

    const directory = page.getByRole("main");
    await directory.getByRole("button", { name: "Resources", exact: true }).click();
    const search = directory.getByRole("searchbox", { name: "Search services" });
    const noResults = directory.getByRole("status").filter({ has: page.getByRole("heading") });
    await expect(noResults.getByRole("heading")).toHaveText("No Results");
    await search.fill("missing service");
    await expect(noResults.getByRole("heading")).toHaveText("No Results for “missing service”");
    await expect(noResults.getByText("Check the spelling or try a new search.", { exact: true })).toBeVisible();

    const opened = desktop.waitForEvent("window");
    await page.keyboard.press("Control+Comma");
    const settings = await opened;
    await settings.getByRole("combobox", { name: "Language" }).selectOption("zh-Hant");
    await expect(page.locator("html")).toHaveAttribute("lang", "zh-Hant");
    await expect(page.getByRole("listitem").filter({ hasText: "選課系統" })).toBeVisible();
    await expect(page.getByText("Course Selection System", { exact: true })).toHaveCount(0);
    const requestsInBothLanguages = portalRequests;

    await settings.getByRole("combobox", { name: "語言" }).selectOption("en");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByText("Course Selection System", { exact: true })).toBeVisible();
    await expect(page.getByText("選課系統", { exact: true })).toHaveCount(0);
    expect(portalRequests).toBe(requestsInBothLanguages);
  });
});

portalTest.describe("discarding the saved school directory", () => {
  portalTest.use({ systemLanguages: ["en-US"] });

  const englishPortalPage = portalPage.replace("學籍資料", "Student Record");

  async function savedDirectoryLanguages(testInfo: TestInfo) {
    const cache = desktopProfilePath(testInfo, "feature-cache", "personal", "information-system");
    const languages: string[] = [];
    for await (const file of glob("*/*.json", { cwd: cache })) languages.push(basename(file));
    return languages.sort();
  }

  async function openEnglishDirectory(page: Page) {
    await page.getByRole("navigation").getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("button", { name: "Information System", exact: true }).click();
  }

  async function selectLanguage(page: Page, settings: Page, language: "en" | "zh-Hant") {
    const name = language === "en" ? "語言" : "Language";
    await settings.getByRole("combobox", { name }).selectOption(language);
    await expect(page.locator("html")).toHaveAttribute("lang", language);
  }

  async function saveBothDirectories(desktop: ElectronApplication, page: Page, testInfo: TestInfo) {
    await expect(await signInToSchool(page)).toHaveCount(0);
    await openEnglishDirectory(page);
    await expect(page.getByText("Student Record", { exact: true })).toBeVisible();
    const settings = await openSettings(desktop, page, "general");
    await selectLanguage(page, settings, "zh-Hant");
    await expect(page.getByText("學籍資料", { exact: true })).toBeVisible();
    await selectLanguage(page, settings, "en");
    await expect(page.getByText("Student Record", { exact: true })).toBeVisible();
    expect(await savedDirectoryLanguages(testInfo)).toEqual(["en.json", "zh.json"]);
  }

  portalTest("sign-out deletes both saved directory languages", async ({ desktop, page, schoolHandler }, testInfo) => {
    schoolHandler.respond = fakeSchoolLogin({ portalPage, englishPortalPage });
    await saveBothDirectories(desktop, page, testInfo);

    await signOutInSettings(desktop, page);
    await expect(await loginScreen(page)).toBeVisible();
    expect(await savedDirectoryLanguages(testInfo), "both language snapshots should be deleted").toEqual([]);
  });

  portalTest("changing student deletes both saved directory languages and fetches both lists again", async ({
    desktop, page, schoolHandler,
  }, testInfo) => {
    schoolHandler.respond = fakeSchoolLogin({ portalPage, englishPortalPage });
    await saveBothDirectories(desktop, page, testInfo);

    const otherStudentId = "OTHER-STUDENT";
    const newSchool = fakeSchoolLogin({
      // A refused saved password would be waited out quietly, so the old student's still works here.
      studentIds: [fakeStudentId, otherStudentId],
      portalPage: portalPage.replace("學籍資料", "新的學籍資料"),
      englishPortalPage: englishPortalPage.replace("Student Record", "New Student Record"),
    });
    const directoryReads = new Set<string>();
    schoolHandler.respond = (request, response) => {
      // Expire the old student's timetable session so its usual sign-in-again prompt opens.
      if (request.url === "/ChooseList/D01/D01") {
        return response.writeHead(302, { location: "https://ssoam2.ntust.edu.tw/account/login?service=courses" }).end();
      }
      if (request.headers.cookie === "portal-session=yes" && (request.url === "/student" || request.url === "/EN/student")) {
        directoryReads.add(request.url);
      }
      return newSchool(request, response);
    };
    await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
    await page.getByRole("alert").getByRole("button", { name: "Sign in again", exact: true }).click();
    await expect(await signInToSchool(page, { studentId: otherStudentId })).toHaveCount(0);
    expect(await savedDirectoryLanguages(testInfo), "the previous student's snapshots should be deleted").toEqual([]);
    expect(directoryReads.size).toBe(0);

    await openEnglishDirectory(page);
    await expect(page.getByText("New Student Record", { exact: true })).toBeVisible();
    await expect(page.getByText("Student Record", { exact: true })).toHaveCount(0);
    const settings = await openSettings(desktop, page, "general");
    await selectLanguage(page, settings, "zh-Hant");
    await expect(page.getByText("新的學籍資料", { exact: true })).toBeVisible();
    await expect(page.getByText("學籍資料", { exact: true })).toHaveCount(0);
    expect(directoryReads).toEqual(new Set(["/student", "/EN/student"]));
  });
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

for (const { title, retryExpires, savedDirectory } of [
  { title: "an expired portal cookie is cleared before signing in again and reading the directory", retryExpires: false, savedDirectory: true },
  { title: "a failed portal re-login retry keeps the saved directory and shows failed sync", retryExpires: true, savedDirectory: true },
  { title: "a failed portal re-login retry without a saved directory shows load failure and Retry", retryExpires: true, savedDirectory: false },
]) {
  portalTest(title, async ({ desktop, page, schoolHandler }) => {
    const portal = "https://i.ntust.edu.tw";
    const sso = "https://ssoam2.ntust.edu.tw";
    const school = fakeSchoolLogin({ portalPage });
    let expired = !savedDirectory;
    let credentialPosts = 0;
    let outsideRequests = 0;
    const studentCookies: string[] = [];
    const callbackCookies: string[] = [];
    schoolHandler.respond = (request, response) => {
      if (expired) {
        const origin = request.headers["x-tigerduck-test-school-origin"];
        const cookie = request.headers.cookie ?? "";
        if (origin === portal && request.url === "/student") {
          studentCookies.push(cookie);
          if (savedDirectory && studentCookies.length === 1) {
            return response.writeHead(302, { location: "https://expired.example.test/portal" }).end();
          }
          if (retryExpires && studentCookies.length === (savedDirectory ? 5 : 4)) {
            return response.writeHead(302, { location: sso + "/account/login?service=expired" }).end();
          }
        }
        if (request.url === "/portal") outsideRequests += 1;
        if (origin === sso && request.method === "POST" && request.url === "/account/login") credentialPosts += 1;
        if (origin === portal && request.url === "/portal-callback") callbackCookies.push(cookie);
      }
      return school(request, response);
    };

    await openSchoolSystem(page);
    const service = page.getByText("學籍資料", { exact: true });
    if (savedDirectory) {
      await expect(service).toBeVisible();
      await advanceMainClock(desktop, 25);
      expired = true;
      await reopenChineseDirectory(page);
    }

    if (retryExpires) {
      await expect(page.getByRole("button", { name: "同步狀態", exact: true })).toHaveAccessibleDescription("失敗");
      if (savedDirectory) {
        await expect(page.getByRole("alert")).toHaveCount(0);
      } else {
        await expect(page.getByRole("heading", { name: "無法載入資訊系統" })).toBeVisible();
        await expect(page.getByRole("alert")).toHaveText("伺服器回應無效");
        await expect(page.getByRole("button", { name: "重試", exact: true })).toBeEnabled();
      }
    }
    // The saved links can appear before the portal has finished recovering.
    await expect(page.getByRole("button", { name: "重新整理", exact: true })).toBeEnabled();
    if (savedDirectory) await expect(service).toBeVisible();
    expect(studentCookies).toEqual([
      ...(savedDirectory ? ["portal-session=yes"] : []), "", "", "portal-session=yes", "portal-session=yes",
    ]);
    expect(callbackCookies).toEqual([""]);
    expect(credentialPosts).toBe(1);
    expect(outsideRequests).toBe(0);
  });
}

for (const savedDirectory of [false, true]) {
  portalTest(`portal SSO does not sign in with ${savedDirectory ? "a saved directory" : "no saved directory"}`, async ({
    page, schoolHandler,
  }) => {
    let rejectPortalSignIn = !savedDirectory;
    let credentialPosts = 0;
    const school = fakeSchoolLogin({ portalPage });
    schoolHandler.respond = (request, response) => {
      if (rejectPortalSignIn && request.headers["x-tigerduck-test-school-origin"] === "https://i.ntust.edu.tw" &&
          request.url === "/student" && request.headers.cookie === "portal-session=yes") {
        return response.end("<html><body>Session expired</body></html>");
      }
      if (rejectPortalSignIn && request.method === "POST" && request.url === "/account/login" &&
          request.headers.cookie?.includes("portal-antiforgery=yes")) {
        credentialPosts += 1;
        return response.end("<html><body>Signed out</body></html>");
      }
      return school(request, response);
    };

    await openSchoolSystem(page);
    const service = page.getByRole("button", { name: "學籍資料", exact: true });
    if (savedDirectory) {
      await expect(service).toBeVisible();
      rejectPortalSignIn = true;
      await page.getByRole("button", { name: "重新整理", exact: true }).click();
    }
    await expect(page.getByRole("button", { name: "同步狀態", exact: true })).toHaveAccessibleDescription("失敗");
    expect(credentialPosts).toBe(1);
    if (savedDirectory) {
      await expect(service).toBeVisible();
      await expect(page.getByRole("alert")).toHaveCount(0);
    } else {
      await expect(page.getByRole("heading", { name: "無法載入資訊系統" })).toBeVisible();
      await expect(page.getByRole("alert")).toHaveText("尚未登入");
      rejectPortalSignIn = false;
      await page.getByRole("button", { name: "重試", exact: true }).click();
      await expect(service).toBeVisible();
    }
  });
}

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
  expect(events).toEqual(["stale form", "fresh form", "fresh form submitted"]);
  expect(recovered && "groups" in recovered ? recovered.groups : recovered).toHaveLength(6);
  expect(await readDirectory()).toEqual(recovered);
  expect(events).toHaveLength(3);
});

portalTest("expired portal and historical timetable recover in the same school session", async ({ page, schoolHandler }) => {
  const sso = "https://ssoam2.ntust.edu.tw";
  const portal = "https://i.ntust.edu.tw";
  const score = "https://stuinfosys.ntust.edu.tw";
  const scoreRoot = "/StuScoreQueryServ/";
  const transcript = scoreRoot + "StuScoreQuery/DisplayAll";
  const portalSchool = fakeSchoolLogin({ portalPage });
  const timetableSchool = fakeTimetable("Current", { historical: true, language: "zh" });
  const freshPortalForm = Promise.withResolvers<void>();
  const releasePortalForm = Promise.withResolvers<void>();
  const expiredTranscript = Promise.withResolvers<void>();
  const scoreForm = Promise.withResolvers<void>();
  const events: string[] = [];
  let generation = 0;
  const login = (service: string) => `/account/login?service=${service}`;

  schoolHandler.respond = async (request, response) => {
    const origin = request.headers["x-tigerduck-test-school-origin"];
    const url = new URL(request.url ?? "/", sso);
    const cookies = (request.headers.cookie ?? "").split("; ");
    if (origin === portal && url.pathname === "/student" && !cookies.includes("portal-session=yes")) {
      return response.writeHead(302, { location: sso + login("portal") }).end();
    }
    if (origin === score && url.pathname === transcript && !cookies.includes("score-session=yes")) {
      expiredTranscript.resolve();
      return response.writeHead(302, { location: sso + login("score") }).end();
    }
    if (origin === score && url.pathname === scoreRoot) {
      return response.writeHead(302, { location: sso + login("score") }).end();
    }
    if (origin === score && url.pathname === scoreRoot + "callback") {
      response.setHeader("Set-Cookie", "score-session=yes; Path=/; Secure; HttpOnly");
      return response.end("Score home");
    }
    if (origin === portal && url.pathname === "/portal-recovery-callback") {
      return response.writeHead(302, {
        location: "/student", "Set-Cookie": "portal-session=yes; Path=/; Secure; HttpOnly",
      }).end();
    }
    const service = url.searchParams.get("service");
    if (origin === sso && url.pathname === "/account/login" && (service === "portal" || service === "score")) {
      if (request.method === "GET") {
        const issued = ++generation;
        events.push(`form ${service} #${issued}`);
        if (service === "score") scoreForm.resolve();
        if (service === "portal" && !cookies.some((cookie) => cookie.startsWith("sso-session="))) {
          freshPortalForm.resolve();
          await releasePortalForm.promise;
        }
        response.setHeader("Set-Cookie", [
          `antiforgery=flow-${issued}; Path=/account; Secure; HttpOnly`,
          `sso-session=flow-${issued}; Path=/; Secure; HttpOnly`,
        ]);
        return response.end(`<form id="loginForm" action="${login(service)}">
          <input name="__RequestVerificationToken" value="form-${issued}">
          <input name="Username"><input name="Password" type="password">
        </form>`);
      }
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      const fields = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
      const token = fields.get("__RequestVerificationToken");
      const valid = token === `form-${generation}` && cookies.includes(`antiforgery=flow-${generation}`) &&
        cookies.includes(`sso-session=flow-${generation}`) &&
        fields.get("Username") === fakeStudentId && fields.get("Password") === fakePassword;
      events.push(`post ${service} ${token}: ${valid ? "accepted" : `rejected (active #${generation})`}`);
      if (!valid) return response.writeHead(400).end();
      return response.writeHead(302, {
        location: service === "portal" ? portal + "/portal-recovery-callback" : score + scoreRoot + "callback",
        "Set-Cookie": "sso-session=yes; Path=/; Secure; HttpOnly",
      }).end();
    }
    return (origin === portal ? portalSchool : timetableSchool)(request, response);
  };

  await expect(await signInToSchool(page)).toHaveCount(0);
  const directory = page.evaluate(() => window.tigerDuck.getInformationSystem("zh")).catch(() => null);
  try {
    await freshPortalForm.promise;
    const history = page.evaluate(() => window.tigerDuck.historicalTimetable("1222"));
    await expiredTranscript.promise;
    // The two reads have overlapped. Give a competing SSO request a chance to reach the
    // server while the portal holds its form. A queued recovery cannot reach this gate.
    const deadline = AbortSignal.timeout(1_000);
    await Promise.race([scoreForm.promise, new Promise<void>((resolve) => deadline.addEventListener("abort", () => resolve(), { once: true }))]);
    releasePortalForm.resolve();

    const [result, historical] = await Promise.all([directory, history]);
    const detail = events.join("\n");
    expect(result && "groups" in result ? result.groups : result, detail).toHaveLength(6);
    expect(historical, detail).toMatchObject({
      status: "updated",
      snapshot: { data: { semester: "1222", courses: [expect.objectContaining({ courseNo: "CS7654321" })] } },
    });
    expect(events.filter((event) => event.startsWith("post ")), detail).toEqual([
      expect.stringMatching(/^post portal form-\d+: accepted$/),
      expect.stringMatching(/^post score form-\d+: accepted$/),
    ]);
  } finally {
    releasePortalForm.resolve();
  }
});

portalTest("an invalid directory still unreadable after school sign-in displays an error and keeps the account", async ({ page, schoolHandler }) => {
  const school = fakeSchoolLogin({
    portalPage: '<div id="service"><div id="service-1"><a href="javascript:void(0)">Invalid</a></div></div>',
  });
  let studentReads = 0;
  let credentialPosts = 0;
  schoolHandler.respond = (request, response) => {
    if (request.url === "/student") studentReads += 1;
    if (request.method === "POST" && request.url === "/account/login") credentialPosts += 1;
    return school(request, response);
  };

  await openSchoolSystem(page);
  await expect(page.getByRole("heading", { name: "無法載入資訊系統" })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveText("伺服器回應無效");
  const dot = page.getByRole("main").getByRole("button", { name: "同步狀態", exact: true });
  const details = page.getByRole("group", { name: "同步狀態" });
  await expect(dot).toHaveAccessibleDescription("失敗");
  await dot.click();
  await expect(details.getByText("失敗", { exact: true })).toBeVisible();
  await expect(details.getByText("上次更新", { exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  // The first read already found the stale SSO form. Fetch a fresh form, complete the callback, then retry the read.
  expect(studentReads).toBe(4);
  expect(credentialPosts).toBe(1);
  await expect(page.getByText("未搜尋到任何服務")).toHaveCount(0);
  expect(await page.evaluate(() => window.tigerDuck.getSchoolStudentId())).toBe(fakeStudentId);

  schoolHandler.respond = fakeSchoolLogin({ portalPage });
  await page.getByRole("button", { name: "重試", exact: true }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "學籍資料" })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(dot).toHaveAccessibleDescription("正常");
  await dot.click();
  await expect(details.getByText("剛剛", { exact: true })).toBeVisible();
});

for (const recovery of ["Retry", "Refresh", "24 hours", "a new sign-in"] as const) {
  portalTest(`an unreadable portal stays failed on reopen and can recover after ${recovery}`, async ({ desktop, page, schoolHandler }) => {
    let studentReads = 0;
    let school = fakeSchoolLogin({ portalPage: '<div id="service"></div>' });
    schoolHandler.respond = (request, response) => {
      if (request.url === "/student") studentReads += 1;
      return school(request, response);
    };

    await openSchoolSystem(page);
    const failure = page.getByRole("alert").filter({ hasText: "伺服器回應無效" });
    await expect(failure).toBeVisible();
    const failedReads = studentReads;
    expect(failedReads).toBeGreaterThan(0);
    await advanceMainClock(desktop, 23);

    await reopenChineseDirectory(page);
    await expect(failure).toBeVisible();
    await expect(page.getByRole("button", { name: "同步狀態", exact: true })).toHaveAccessibleDescription("失敗");
    expect(studentReads).toBe(failedReads);

    school = fakeSchoolLogin({ portalPage });
    if (recovery === "Retry") {
      await page.getByRole("button", { name: "重試", exact: true }).click();
    } else if (recovery === "Refresh") {
      await page.getByRole("button", { name: "重新整理", exact: true }).click();
    } else if (recovery === "24 hours") {
      await advanceMainClock(desktop, 25);
      await reopenChineseDirectory(page);
    } else {
      await signOutInSettings(desktop, page);
      await expect(await loginScreen(page)).toBeVisible();
      await openSchoolSystem(page);
    }
    await expect(page.getByRole("button", { name: "學籍資料", exact: true })).toBeVisible();
    expect(studentReads).toBeGreaterThan(failedReads);
  });
}

portalTest("the directory keeps its links while a dropped connection waits, recovers, or is hurried", async ({
  desktopOptions, schoolHandler,
}, testInfo) => {
  const updated = portalPage.replace("學籍資料", "學籍資料更新");
  const nextStudent = "NEXT-STUDENT";
  const school = fakeSchoolLogin({ studentIds: [fakeStudentId, nextStudent] });
  let directory = portalPage;
  let disconnect = false;
  let reads = 0;
  let posts = 0;
  schoolHandler.respond = (request, response) => {
    if (request.method === "POST" && request.url?.startsWith("/account/login")) posts += 1;
    if (request.url === "/student" && request.headers["x-tigerduck-test-school-origin"] === "https://i.ntust.edu.tw") {
      reads += 1;
      if (disconnect) return void response.destroy();
      return response.end(directory);
    }
    return school(request, response);
  };
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await openSchoolSystem(page);
    const refresh = page.getByRole("button", { name: "重新整理", exact: true });
    const cached = page.getByRole("button", { name: "學籍資料", exact: true });
    const replacement = page.getByRole("button", { name: "學籍資料更新", exact: true });
    await expect(cached).toBeVisible();
    expect(reads).toBe(1);
    const initialPosts = posts;
    disconnect = true;
    await refresh.click();
    await expect.poll(() => mainClockWaits(desktop)).toContain(1000);
    await expect(cached).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
    await advanceRetryClock(desktop, 999);
    expect(reads).toBe(2);
    disconnect = false;
    directory = updated;
    await advanceRetryClock(desktop, 1);
    await expect(replacement).toBeVisible();
    expect(reads).toBe(3);

    disconnect = true;
    await refresh.click();
    await expect.poll(() => mainClockWaits(desktop)).toContain(1000);
    disconnect = false;
    directory = portalPage;
    await refresh.click();
    await expect(cached).toBeVisible();
    expect(reads).toBe(5);
    expect(posts).toBe(initialPosts);

    disconnect = true;
    await refresh.click();
    for (const [attempt, delay] of [1000, 3000, 5000].entries()) {
      await expect.poll(() => reads).toBe(6 + attempt);
      await expect.poll(() => mainClockWaits(desktop)).toContain(delay);
      await expect(cached).toBeVisible();
      await expect(page.getByRole("alert")).toHaveCount(0);
      await advanceRetryClock(desktop, delay);
    }
    await expect(page.getByRole("button", { name: "同步狀態", exact: true })).toHaveAccessibleDescription("失敗");
    await expect(cached).toBeVisible();
    expect(reads).toBe(9);

    await refresh.click();
    await expect.poll(() => mainClockWaits(desktop)).toContain(1000);
    await signOutInSettings(desktop, page);
    await expect(cached).toHaveCount(0);
    await advanceRetryClock(desktop, 9000);
    expect(reads).toBe(10);
    expect(posts).toBe(initialPosts);

    disconnect = false;
    directory = updated;
    await expect(await signInToSchool(page, { studentId: nextStudent })).toHaveCount(0);
    await navigateToSchoolSystem(page);
    await expect(replacement).toBeVisible();
    await expect(cached).toHaveCount(0);
    expect(reads).toBe(11);
  }, testInfo, { ...desktopOptions, mainClockStartsAt: Date.UTC(2026, 11, 13) });
});

portalTest("a dropped portal connection explains the failure and Retry loads the directory", async ({ desktop, page, schoolHandler }) => {
  const school = fakeSchoolLogin({ portalPage });
  await desktop.evaluate(({ shell }) => {
    const opened: string[] = [];
    Reflect.set(shell, "testOpenedServices", opened);
    shell.openExternal = async (url) => { opened.push(url); };
  });
  schoolHandler.respond = (request, response) => {
    if (request.url === "/student" && request.headers["x-tigerduck-test-school-origin"] === "https://i.ntust.edu.tw") {
      response.destroy();
      return;
    }
    return school(request, response);
  };

  await openSchoolSystem(page);
  await expect(page.getByRole("heading", { name: "無法載入資訊系統" })).toBeVisible({ timeout: 12_000 });
  await expect(page.getByRole("alert")).toHaveText("無法連線，請檢查網路連線");

  schoolHandler.respond = school;
  await page.getByRole("button", { name: "重試", exact: true }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "學籍資料" })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(await desktop.evaluate(({ shell }) => Reflect.get(shell, "testOpenedServices"))).toEqual([]);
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
  const result = await page.evaluate(() => window.tigerDuck.getInformationSystem("zh"));
  if ("error" in result) throw new Error(result.error);
  expect(result.groups.find(({ category }) => category === "service-2")?.links).toEqual([
    { name: "學籍資料", url: "https://i.ntust.edu.tw/current/record" },
  ]);
});

portalTest("the student directory follows a silent SSO return without submitting credentials", async ({ page, schoolHandler }) => {
  const sso = "https://ssoam2.ntust.edu.tw";
  const portal = "https://i.ntust.edu.tw";
  const school = fakeSchoolLogin({ portalPage });
  schoolHandler.respond = school;
  await expect(await signInToSchool(page)).toHaveCount(0);

  const visits: string[] = [];
  schoolHandler.respond = (request, response) => {
    const origin = request.headers["x-tigerduck-test-school-origin"];
    if (origin === portal && request.url === "/student") {
      visits.push("student");
      return response.writeHead(302, { location: sso + "/silent-return" }).end();
    }
    if (origin === sso && request.url === "/silent-return" && request.headers.cookie?.includes("sso-session=yes")) {
      visits.push("SSO");
      return response.writeHead(302, { location: portal + "/current/student" }).end();
    }
    if (origin === portal && request.url === "/current/student") {
      visits.push("directory");
      return response.end(portalPage.replace("/student/record", "record"));
    }
    if (origin === sso && request.method === "POST") visits.push("credential POST");
    return school(request, response);
  };

  const result = await page.evaluate(() => window.tigerDuck.getInformationSystem("zh"));
  if ("error" in result) throw new Error(result.error);
  expect(result.groups).toHaveLength(6);
  expect(result.groups.find(({ category }) => category === "service-2")?.links).toEqual([
    { name: "學籍資料", url: "https://i.ntust.edu.tw/current/record" },
  ]);
  expect(visits).toEqual(["student", "SSO", "directory"]);
});

portalTest("a silent SSO return still works after waiting through a slow portal recovery", async ({ page, schoolHandler }, testInfo) => {
  portalTest.setTimeout(45_000);
  const sso = "https://ssoam2.ntust.edu.tw";
  const portal = "https://i.ntust.edu.tw";
  const score = "https://stuinfosys.ntust.edu.tw";
  const transcript = "/StuScoreQueryServ/StuScoreQuery/DisplayAll";
  const school = fakeSchoolLogin({ portalPage });
  const timetable = fakeTimetable("Current", { historical: true, language: "zh" });
  schoolHandler.respond = school;
  await expect(await signInToSchool(page)).toHaveCount(0);

  const freshForm = Promise.withResolvers<void>();
  const queuedRead = Promise.withResolvers<void>();
  const visits: { event: string; elapsedMs: number }[] = [];
  const start = performance.now();
  const record = (event: string) => visits.push({ event, elapsedMs: Math.round(performance.now() - start) });

  schoolHandler.respond = async (request, response) => {
    const origin = request.headers["x-tigerduck-test-school-origin"];
    const url = new URL(request.url ?? "/", sso);
    const cookies = request.headers.cookie ?? "";
    if (origin === sso && url.pathname === "/account/login") {
      if (request.method === "GET" && url.searchParams.has("ReturnUrl") && !cookies.includes("sso-session=")) {
        record("fresh portal form requested");
        freshForm.resolve();
        await queuedRead.promise;
        await delay(12_000);
        record("fresh portal form served");
      } else if (request.method === "POST" && request.headers.referer?.startsWith(sso + "/account/login?ReturnUrl=")) {
        record("portal credentials submitted");
        await delay(12_000);
        record("portal credential response");
      }
    }
    if (origin === score && url.pathname === transcript) {
      if (cookies.includes("score-silent=yes")) {
        record("transcript served");
        return timetable(request, response);
      }
      record("transcript redirected to SSO");
      response.writeHead(302, { location: sso + "/score-silent-return" }).end();
      queuedRead.resolve();
      return;
    }
    if (origin === sso && url.pathname === "/score-silent-return" && cookies.includes("sso-session=portal")) {
      record("silent SSO return");
      return response.writeHead(302, { location: score + "/score-callback" }).end();
    }
    if (origin === score && url.pathname === "/score-callback") {
      return response.writeHead(302, {
        location: transcript, "Set-Cookie": "score-silent=yes; Path=/; Secure; HttpOnly",
      }).end();
    }
    if (origin === portal && url.pathname === "/student" && cookies.includes("portal-session=yes")) {
      record("portal directory served");
    }
    return (url.pathname === "/QueryCourse/api//courses" ? timetable : school)(request, response);
  };

  const directory = page.evaluate(() => window.tigerDuck.getInformationSystem("zh")).catch(String);
  await freshForm.promise;
  const history = page.evaluate(() => window.tigerDuck.historicalTimetable("1222")).catch(String);
  const [result, historical] = await Promise.all([directory, history]);
  await testInfo.attach("SSO timing", { body: JSON.stringify({ visits, historical }), contentType: "application/json" });
  expect(typeof result !== "string" && "groups" in result ? result.groups : result).toHaveLength(6);
  expect(historical).toMatchObject({
    status: "updated",
    snapshot: { data: { courses: [expect.objectContaining({ courseNo: "CS7654321" })] } },
  });
  expect(visits.map(({ event }) => event)).toEqual([
    "fresh portal form requested", "transcript redirected to SSO", "fresh portal form served",
    "portal credentials submitted", "portal credential response", "portal directory served",
    "portal directory served", "silent SSO return", "transcript served",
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

portalTest("portal sign-in follows a redirect to another NTUST host like Mac and still fails", async ({ page, schoolHandler }) => {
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
  // Mac's CredentialPost follows a 302 after the password post as a GET to any https host; the
  // desktop app follows it within the hosts the school TLS pins cover.
  expect(unlistedRequests).toBe(1);
});
