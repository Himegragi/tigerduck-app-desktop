import type { ElectronApplication, Page } from "@playwright/test";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import type { IncomingHttpHeaders, RequestListener } from "node:http";
import { text } from "node:stream/consumers";
import { withTeachingTerm } from "./fixtures/course-changes";
import { fakeTimetable, timetableCourseNo, timetableSemester } from "./fixtures/timetable";
import {
  changeEndpoint, confirmEndpointChange, endpointChangeAlert, endpointChangeSection, otherBackend, saveEndpoint,
  tigerDuckMeta,
} from "./fixtures/backend-endpoint";
import { signInAndShowBulletins } from "./fixtures/bulletins";
import { desktopProfilePath, withDesktop } from "./fixtures/electron";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { fakeSchoolLogin, fakeStudentId, fakeTigerDuckSession, withFakeTigerDuckLogin } from "./fixtures/school-login";
import { switchAwayAndBack } from "./fixtures/window-return";
import { openSettings, signInFromSettings } from "./fixtures/settings";
import { loginScreen, signInToSchool, skipStartupLogin } from "./fixtures/sign-in";
import { fakeEmptyTigerSync } from "./fixtures/tigersync";
import { fakeMarkRecordingTigerSync, ignoreAssignment, signInWithTigerSyncOff } from "./fixtures/tigersync-marks";

// Like the Mac app (ADR 0022, DebugEndpointViewModel, EndpointChangeSignOut): moving to another
// backend asks first and signs out before the new address is used, so the login token issued by
// one backend never reaches another.

test.use({ systemLanguages: ["zh-TW"] });

const bearer = `Bearer ${fakeTigerDuckSession.access_token}`;

/** Wraps `respond` so every request's path, method and headers are kept, in order. */
function recording(respond: RequestListener) {
  const requests: Array<{ method?: string; path: string; headers: IncomingHttpHeaders }> = [];
  const listener: RequestListener = (request, response) => {
    requests.push({
      method: request.method, path: new URL(request.url ?? "/", "http://127.0.0.1").pathname, headers: request.headers,
    });
    respond(request, response);
  };
  return { requests, listener };
}

/** The request that removes this device. A sign-out does not wait for it. */
function removal(requests: ReturnType<typeof recording>["requests"]) {
  return requests.find(({ method, path }) => method === "DELETE" && path.startsWith("/v4/devices/"));
}

function effectiveEndpoint(settings: Page) {
  return settings.getByRole("region", { name: "目前端點", exact: true });
}

async function otherSettings(desktop: ElectronApplication, page: Page) {
  return openSettings(desktop, page, "other");
}

async function signIn(page: Page) {
  await expect(await signInToSchool(page)).toHaveCount(0);
}

test("登入中改成另一個後端時先詢問，取消就什麼都不變", async ({ desktop, page, backendHandler, schoolHandler }) => {
  await using other = await otherBackend();
  schoolHandler.respond = fakeSchoolLogin();
  backendHandler.respond = withFakeTigerDuckLogin(fakeTeachingTerm);
  await signIn(page);
  const settings = await otherSettings(desktop, page);

  await saveEndpoint(settings, `${other.origin}/v4`);
  const alert = await endpointChangeAlert(settings);
  await expect(alert).toContainText("登入後，這個端點會收到你的學號和 Moodle token。已登入的帳號都會登出。");
  await expect(alert.getByRole("button")).toHaveText(["取消", "更改"]);
  await alert.getByRole("button", { name: "取消", exact: true }).click();

  await expect(alert).toHaveCount(0);
  await expect(effectiveEndpoint(settings)).not.toContainText(other.origin);
  await expect(await loginScreen(page)).toHaveCount(0);
  expect(other.paths).toEqual(["/health", "/version"]);
});

test("確認更換後先登出，再改用新位址，登入憑證不會送到新位址", async ({
  desktop, page, backendHandler, schoolHandler, backendOrigin,
}) => {
  await using other = await otherBackend();
  const old = recording(withFakeTigerDuckLogin(fakeTeachingTerm));
  schoolHandler.respond = fakeSchoolLogin();
  backendHandler.respond = old.listener;
  await signIn(page);
  const settings = await otherSettings(desktop, page);

  const change = await changeEndpoint(settings, `${other.origin}/v4`);
  await expect(change.getByRole("status")).toHaveText("已儲存。");
  await expect(effectiveEndpoint(settings)).toContainText(`${other.origin}/v4`);
  await expect(await loginScreen(page)).toBeVisible();

  // The device is removed from the old backend, which ends its session, with the token it issued.
  await expect.poll(() => removal(old.requests)?.headers.authorization).toBe(bearer);
  await page.evaluate(() => window.tigerDuck.requestTigerSync());
  await skipStartupLogin(page);
  await expect(page.getByText("尚未登入，無法查看公告")).toBeVisible();
  expect(other.paths).not.toContain("/v4/bulletins");
  expect(other.requests.filter(({ headers }) => headers.authorization)).toEqual([]);
  expect(backendOrigin).not.toBe(other.origin);
});

test("改成同一個後端的另一種寫法時直接儲存，不詢問也不登出", async ({
  desktop, page, backendHandler, schoolHandler, backendOrigin,
}) => {
  schoolHandler.respond = fakeSchoolLogin();
  backendHandler.respond = withFakeTigerDuckLogin(tigerDuckMeta);
  await signIn(page);
  const settings = await otherSettings(desktop, page);

  const change = await saveEndpoint(settings, `${backendOrigin}/v3/`);
  await expect(change.getByRole("status")).toHaveText("已儲存。");
  await expect(await endpointChangeAlert(settings)).toHaveCount(0);
  await expect(change.getByRole("button", { name: "重設為預設值", exact: true })).toBeEnabled();
  await expect(await loginScreen(page)).toHaveCount(0);
});

test("確認更換後，同步狀態跟登出一樣全部忘記", async ({ desktop, page, backendHandler, schoolHandler }) => {
  await using other = await otherBackend();
  const school = fakeSchoolLogin();
  schoolHandler.respond = (request, response) => {
    if (request.url === "/StuScoreQueryServ/StuScoreQuery/DisplayAll") return response.writeHead(503).end();
    return school(request, response);
  };
  backendHandler.respond = fakeMarkRecordingTigerSync().respond;
  await signIn(page);
  const syncStatus = () => page.evaluate(async () => {
    const { device, services } = await window.tigerDuck.getSyncStatus();
    return { registered: device.registered, tigerSync: services.tigerSync.state };
  });
  await expect.poll(syncStatus).toEqual({ registered: true, tigerSync: "ok" });
  await page.evaluate(() => window.tigerDuck.getScoreHistory());
  const before = await page.evaluate(() => window.tigerDuck.getSyncStatus());
  expect(before.services.scoreSystem).toMatchObject({ state: "failed", error: "parse-failed" });
  const settings = await otherSettings(desktop, page);

  await changeEndpoint(settings, `${other.origin}/v4`);
  await expect(await loginScreen(page)).toBeVisible();
  const status = await page.evaluate(() => window.tigerDuck.getSyncStatus());
  expect(status.device.registered).toBe(false);
  const cleared = { state: "unknown", syncing: false };
  expect(status.services).toEqual({
    moodle: cleared,
    courseSelection: cleared,
    scoreSystem: cleared,
    tigerSync: cleared,
  });
});

test("重設為預設值前先詢問，確認後登出並回到預設位址", async ({
  desktop, page, backendHandler, schoolHandler, backendOrigin,
}) => {
  const defaultToken = "default-backend-access-token";
  const sync = fakeEmptyTigerSync({}, tigerDuckMeta);
  const defaultBackend = recording((request, response) => {
    if (request.method === "POST" && request.url === "/v4/auth/login") {
      request.resume();
      response.writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify({ ...fakeTigerDuckSession, access_token: defaultToken }));
      return;
    }
    sync(request, response);
  });
  backendHandler.respond = defaultBackend.listener;
  await using other = await otherBackend(withFakeTigerDuckLogin(tigerDuckMeta));
  schoolHandler.respond = fakeSchoolLogin();
  await skipStartupLogin(page);
  let settings = await otherSettings(desktop, page);
  const change = await endpointChangeSection(settings);
  const reset = change.getByRole("button", { name: "重設為預設值", exact: true });
  await expect(reset).toBeDisabled();

  // Signed out, the alert still asks, with nothing more to say.
  await saveEndpoint(settings, `${other.origin}/v4`);
  await expect(await endpointChangeAlert(settings))
    .toHaveAccessibleDescription("登入後，這個端點會收到你的學號和 Moodle token。已登入的帳號都會登出。");
  await confirmEndpointChange(settings);
  await expect(effectiveEndpoint(settings)).toContainText(`${other.origin}/v4`);
  await expect(reset).toBeEnabled();

  await signInFromSettings(desktop, page);
  settings = await otherSettings(desktop, page);
  defaultBackend.requests.length = 0;
  await reset.click();
  await confirmEndpointChange(settings);

  await expect(change.getByRole("status")).toHaveText("已重設為預設端點。");
  await expect(effectiveEndpoint(settings)).toContainText(`${backendOrigin}/v4`);
  await expect(change.getByRole("textbox", { name: "API 端點", exact: true })).toHaveValue("");
  await expect(reset).toBeDisabled();
  await expect(await loginScreen(page)).toBeVisible();
  await expect.poll(() => removal(other.requests)?.headers.authorization).toBe(bearer);
  expect(defaultBackend.requests.filter(({ headers }) => headers.authorization)).toEqual([]);

  await signIn(page);
  // This sign-in leaves TigerSync off, but the new session still registers the device.
  await page.evaluate(() => window.tigerDuck.requestTigerSync(true));
  await expect.poll(() => defaultBackend.requests.some(({ path, headers }) =>
    path === "/v4/devices/register" && headers.authorization === `Bearer ${defaultToken}`)).toBe(true);
  expect(defaultBackend.requests.filter(({ path }) => path === "/v4/auth/login")).toHaveLength(1);
  expect(defaultBackend.requests.some(({ headers }) => headers.authorization === bearer)).toBe(false);
});

test.describe("確認視窗列出登出會造成的影響", () => {
  test.use({ systemLanguages: ["en-US"] });

  test("the alert says data not synced with TigerSync will be deleted", async ({
    desktop, page, backendHandler, schoolHandler,
  }) => {
    await using other = await otherBackend();
    schoolHandler.respond = fakeAssignmentSchool();
    backendHandler.respond = fakeMarkRecordingTigerSync().respond;
    await signInWithTigerSyncOff(page);
    await ignoreAssignment(page, "Graph traversal");
    const settings = await otherSettings(desktop, page);

    await saveEndpoint(settings, `${other.origin}/v4`);
    await expect(await endpointChangeAlert(settings)).toHaveAccessibleDescription(
      "After you sign in, this endpoint receives your student ID and Moodle token. Any signed-in accounts will be signed out. " +
      "Data not synced with TigerSync will be deleted.");
  });

  test("the alert says data synced with TigerSync stays on the current endpoint", async ({
    desktop, page, backendHandler, schoolHandler,
  }) => {
    await using other = await otherBackend();
    schoolHandler.respond = fakeAssignmentSchool();
    const tigerSync = fakeMarkRecordingTigerSync();
    backendHandler.respond = tigerSync.respond;
    await signIn(page);
    await ignoreAssignment(page, "Graph traversal");
    await expect.poll(() => tigerSync.sent).toEqual(["archived"]);
    await expect.poll(() => page.evaluate(() => window.tigerDuck.deletesUnsyncedData())).toBe(false);
    const settings = await otherSettings(desktop, page);

    await saveEndpoint(settings, `${other.origin}/v4`);
    await expect(await endpointChangeAlert(settings)).toHaveAccessibleDescription(
      "After you sign in, this endpoint receives your student ID and Moodle token. Any signed-in accounts will be signed out. " +
      "Data synced with TigerSync will stay on the current endpoint.");
  });
});

test("儲存的位址不再符合規則時，說明原因並改用預設位址", async ({ backendOrigin, schoolOrigin, backendHandler, schoolHandler }, testInfo) => {
  schoolHandler.respond = fakeSchoolLogin();
  const requests: string[] = [];
  backendHandler.respond = withFakeTigerDuckLogin((request, response) => {
    requests.push(new URL(request.url ?? "/", "http://127.0.0.1").pathname);
    response.writeHead(404).end();
  });
  await mkdir(desktopProfilePath(testInfo), { recursive: true });
  await writeFile(desktopProfilePath(testInfo, "backend-endpoint.json"),
    JSON.stringify({ data: "http://api.example.com/v4", lastUpdatedAt: new Date().toISOString() }));

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await signInAndShowBulletins(page);
    await expect.poll(() => requests).toContain("/v4/bulletins");
    const settings = await otherSettings(desktop, page);

    await expect(effectiveEndpoint(settings)).toContainText(`${backendOrigin}/v4`);
    const stale = settings.getByRole("region", { name: "已儲存的端點不再有效", exact: true });
    await expect(stale).toContainText("http://api.example.com/v4");
    await expect(stale).toContainText("它不再符合下方規則，目前使用預設端點。請重新儲存或清除。");
    const change = await endpointChangeSection(settings);
    await expect(change.getByRole("textbox", { name: "API 端點", exact: true })).toHaveValue("http://api.example.com/v4");
  }, testInfo, {
    systemLanguages: ["zh-TW"], testEndpoints: { backend: backendOrigin, school: schoolOrigin }, testKeystore: "unavailable",
  });
});

async function profileText(testInfo: Parameters<typeof desktopProfilePath>[0]) {
  const profile = desktopProfilePath(testInfo);
  const files = await readdir(profile, { recursive: true, withFileTypes: true });
  const texts = await Promise.all(files.filter((file) => file.isFile())
    .map((file) => readFile(`${file.parentPath}/${file.name}`).then((data) => data.toString("latin1"), () => "")));
  return texts.join("\n");
}

for (const [keystore, title] of [
  ["available", "有作業系統保管機制時，位址加密保存，重新開啟後仍沿用"],
  ["unavailable", "沒有作業系統保管機制時，位址存在設定資料夾，重新開啟後仍沿用"],
] as const) {
  test(title, async ({ backendOrigin, schoolOrigin }, testInfo) => {
    await using other = await otherBackend();
    const launch = (run: (desktop: ElectronApplication, page: Page) => Promise<void>) => withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      await skipStartupLogin(page);
      await run(desktop, page);
    }, testInfo, {
      systemLanguages: ["zh-TW"], testEndpoints: { backend: backendOrigin, school: schoolOrigin }, testKeystore: keystore,
    });

    await launch(async (desktop, page) => {
      const settings = await otherSettings(desktop, page);
      const change = await changeEndpoint(settings, `${other.origin}/v4`);
      await expect(change.getByRole("status")).toHaveText("已儲存。");
    });
    const host = new URL(other.origin).host;
    if (keystore === "available") {
      expect(await profileText(testInfo)).not.toContain(host);
    } else {
      expect(await readFile(desktopProfilePath(testInfo, "backend-endpoint.json"), "utf8")).toContain(host);
    }

    await launch(async (desktop, page) => {
      const settings = await otherSettings(desktop, page);
      await expect(effectiveEndpoint(settings)).toContainText(`${other.origin}/v4`);
    });
  });
}

test("換到另一個後端後，舊後端的公告快取不再使用", async ({ desktop, page, backendHandler, schoolHandler }) => {
  schoolHandler.respond = fakeSchoolLogin();
  const bulletin = {
    id: 105, title: "舊後端的公告", title_clean: null, canonical_org: null, content_tags: [], summary: null,
    posted_at: "2026-11-26T00:00:00Z", is_deleted: false,
  };
  backendHandler.respond = withFakeTigerDuckLogin((request, response) => {
    const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    const body = path === "/v4/bulletins" ? { items: [bulletin], next_cursor: null } : undefined;
    if (!body) return response.writeHead(404).end();
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
  });
  await using other = await otherBackend(withFakeTigerDuckLogin(tigerDuckMeta));
  await signInAndShowBulletins(page);
  await expect(page.getByRole("button", { name: /舊後端的公告/ })).toBeVisible();
  expect(await page.evaluate(() => window.tigerDuck.getCachedBulletinList())).toBeTruthy();

  const settings = await otherSettings(desktop, page);
  await changeEndpoint(settings, `${other.origin}/v4`);
  await expect(effectiveEndpoint(settings)).toContainText(`${other.origin}/v4`);

  expect(await page.evaluate(() => window.tigerDuck.getCachedBulletinList())).toBeUndefined();
  await signInAndShowBulletins(page);
  await expect(page.getByText("無法載入內文", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /舊後端的公告/ })).toHaveCount(0);
});

test("switching backend and student cancels an in-flight course change before showing the new room", async ({
  desktop, page, backendHandler, schoolHandler,
}) => {
  const next = "NEW-STUDENT";
  schoolHandler.respond = fakeTimetable("Networks", { language: "zh", studentIds: [fakeStudentId, next] });
  const path = "/v4/calendar/course-changes";
  const room = (value: string) => JSON.stringify({
    term: timetableSemester, version: value, unchanged: false,
    changes: [{ id: 1, course_no: timetableCourseNo, kind: "room", room: value, class_days: ["2026-07-20"] }],
  });
  const release = Promise.withResolvers<void>();
  let hold = false;
  let pending = false;
  let cancelled = false;
  backendHandler.respond = withTeachingTerm(timetableSemester, async (request, response) => {
    if (request.url !== path) return response.writeHead(404).end();
    request.resume();
    if (!hold) return response.end(room("IB-707"));
    response.on("close", () => { cancelled = !response.writableEnded; });
    pending = true;
    await release.promise;
    return response.end(room("IB-708"));
  });
  const queries: unknown[] = [];
  await using other = await otherBackend(withTeachingTerm(timetableSemester, async (request, response) => {
    if (request.url !== path) return tigerDuckMeta(request, response);
    queries.push(JSON.parse(await text(request)));
    return response.end(room("IB-709"));
  }));
  await page.clock.setFixedTime("2026-07-20T07:00:00+08:00");
  await signIn(page);
  await expect(page.getByText("IB-707").first()).toBeVisible();
  const settings = await otherSettings(desktop, page);
  await saveEndpoint(settings, `${other.origin}/v4`);
  await expect(await endpointChangeAlert(settings)).toBeVisible();
  try {
    hold = true;
    await switchAwayAndBack(page, 2);
    await expect.poll(() => pending).toBe(true);
    await confirmEndpointChange(settings);
    await expect(effectiveEndpoint(settings)).toContainText(other.origin);
    await expect.poll(() => cancelled, { timeout: 2000 }).toBe(true);
    await expect(await signInToSchool(page, { studentId: next })).toHaveCount(0);
    await expect(page.getByText("IB-709").first()).toBeVisible();
  } finally {
    release.resolve();
  }
  expect(queries[0]).toEqual({
    term: timetableSemester, courses: [timetableCourseNo], kinds: ["assessment", "online"],
  });
  await expect(page.getByText(/IB-70[78]/)).toHaveCount(0);
});

test("換到另一個後端再登入時，不沿用先前的課程異動和版本", async ({
  desktop, page, backendHandler, schoolHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Networks", { language: "zh" });
  const path = "/v4/calendar/course-changes";
  backendHandler.respond = withTeachingTerm(timetableSemester, (request, response) => {
    if (request.url !== path) return response.writeHead(404).end();
    return response.end(JSON.stringify({
      term: timetableSemester, version: "old", unchanged: false,
      changes: [{ id: 1, course_no: timetableCourseNo, kind: "room", room: "IB-707", class_days: ["2026-07-20"] }],
    }));
  });
  const queries: unknown[] = [];
  await using other = await otherBackend(withTeachingTerm(timetableSemester, async (request, response) => {
    if (request.url !== path) return tigerDuckMeta(request, response);
    queries.push(JSON.parse(await text(request)));
    return response.destroy();
  }));
  await page.clock.setFixedTime("2026-07-20T07:00:00+08:00");
  await signIn(page);
  await expect(page.getByText("IB-707").first()).toBeVisible();
  expect(await page.evaluate(() => window.tigerDuck.getCachedCourseChanges())).toBeTruthy();
  const settings = await otherSettings(desktop, page);
  await changeEndpoint(settings, `${other.origin}/v4`);
  await expect(effectiveEndpoint(settings)).toContainText(other.origin);
  expect(await page.evaluate(() => window.tigerDuck.getCachedCourseChanges())).toBeUndefined();
  await signIn(page);
  await expect.poll(() => queries[0]).toEqual({
    term: timetableSemester, courses: [timetableCourseNo], kinds: ["assessment", "online"],
  });
  await expect(page.getByText("IB-301").first()).toBeVisible();
  await expect(page.getByText("IB-707")).toHaveCount(0);
});

test("行事曆的學校行事曆連結仍向 TigerDuck 預設伺服器取得，不跟著自訂位址", async ({
  desktop, page, backendHandler, schoolHandler,
}) => {
  const defaultBackend = recording((_request, response) => response.writeHead(404).end());
  backendHandler.respond = defaultBackend.listener;
  await using other = await otherBackend(withFakeTigerDuckLogin(tigerDuckMeta));
  schoolHandler.respond = fakeSchoolLogin();
  await skipStartupLogin(page);
  const settings = await otherSettings(desktop, page);
  await changeEndpoint(settings, `${other.origin}/v4`);
  await expect(effectiveEndpoint(settings)).toContainText(`${other.origin}/v4`);
  await signInFromSettings(desktop, page);
  // The screen closes once the sign-in has finished; a refresh asked for before then is cancelled.
  await expect(await loginScreen(settings)).toHaveCount(0);

  await page.evaluate(() => window.tigerDuck.refreshCalendar());
  expect(defaultBackend.requests.map(({ path }) => path)).toContain("/links/ntust-calendar");
  expect(other.paths).not.toContain("/links/ntust-calendar");
  expect(other.paths).toContain("/v4/calendar/semesters");
});

test("改用預設位址後，自訂後端發的登入憑證不會送到預設位址", async ({
  backendOrigin, schoolOrigin, backendHandler, schoolHandler,
}, testInfo) => {
  const otherToken = "other-backend-access-token";
  await using other = await otherBackend((request, response) => {
    if (request.method === "POST" && request.url === "/v4/auth/login") {
      request.resume();
      response.writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify({ ...fakeTigerDuckSession, access_token: otherToken }));
      return;
    }
    tigerDuckMeta(request, response);
  });
  const defaultBackend = recording(withFakeTigerDuckLogin(fakeTeachingTerm));
  backendHandler.respond = defaultBackend.listener;
  schoolHandler.respond = fakeSchoolLogin();
  const launch = (run: (desktop: ElectronApplication, page: Page) => Promise<void>) => withDesktop(async (desktop) => {
    await run(desktop, await desktop.firstWindow());
  }, testInfo, {
    systemLanguages: ["zh-TW"], testEndpoints: { backend: backendOrigin, school: schoolOrigin }, testKeystore: "available",
  });

  await launch(async (desktop, page) => {
    await skipStartupLogin(page);
    const settings = await otherSettings(desktop, page);
    await changeEndpoint(settings, `${other.origin}/v4`);
    await expect(effectiveEndpoint(settings)).toContainText(`${other.origin}/v4`);
    await signInFromSettings(desktop, page);
    await expect.poll(() => other.paths).toContain("/v4/auth/login");
  });
  // The saved address is gone, as when it no longer passes the rules: the default is used again.
  await rm(desktopProfilePath(testInfo, "backend-endpoint-keystore.json"));
  defaultBackend.requests.length = 0;

  await launch(async (desktop, page) => {
    await expect.poll(() => page.evaluate(() => window.tigerDuck.getSchoolStudentId())).not.toBeNull();
    await page.evaluate(() => window.tigerDuck.requestTigerSync());
    await expect.poll(() => defaultBackend.requests.map(({ path }) => path)).toContain("/v4/auth/login");
    await page.evaluate(() => window.tigerDuck.requestTigerSync());
    // That request returns at once while a sync runs, so the app stays open until the new session is used.
    await expect.poll(() => defaultBackend.requests.some(({ headers }) => headers.authorization === bearer)).toBe(true);
  });
  expect(defaultBackend.requests.filter(({ headers }) => headers.authorization === `Bearer ${otherToken}`)).toEqual([]);
});

test("登出沒能完整完成時，不改用新位址", async ({ desktop, page, backendHandler, schoolHandler, backendOrigin }, testInfo) => {
  await using other = await otherBackend();
  schoolHandler.respond = fakeSchoolLogin();
  backendHandler.respond = withFakeTigerDuckLogin(fakeTeachingTerm);
  await signIn(page);
  // A directory where the read bulletins are kept cannot be deleted as a file, so the sign-out fails.
  await mkdir(desktopProfilePath(testInfo, "bulletin-read-ids.json"), { recursive: true });
  const settings = await otherSettings(desktop, page);

  const change = await changeEndpoint(settings, `${other.origin}/v4`);
  await expect(change.getByRole("alert")).toHaveText("端點可以連線，但儲存失敗，請再試一次。");
  await expect(effectiveEndpoint(settings)).toContainText(`${backendOrigin}/v4`);
  expect(other.requests.filter(({ headers }) => headers.authorization)).toEqual([]);
});
