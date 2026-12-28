import type { RequestListener } from "node:http";
import type { Page } from "@playwright/test";
import { openAssignmentMenu } from "./fixtures/home-assignments";
import { fakeAssignmentSchool } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { withFakeTigerDuckLogin } from "./fixtures/school-login";
import { signInToSchool } from "./fixtures/sign-in";
import { quiet } from "./fixtures/window-return";

test.use({ systemLanguages: ["en-US"] });

const offlineMessage = "Unable to connect. Please check your network connection.";
const calendarPage = "/p/404-1048-78935.php";
const calendarFile = "/var/file/48/1048/img/calendar.ics";

interface Servers {
  /** Every refresh request either fake server received, with the time it arrived. */
  requests: { at: number; method: string | undefined; path: string }[];
  /** Activity for quiet waits. Native focus can revalidate the public greeting at any time. */
  settlingRequests: { at: number }[];
  /** While set, both servers drop every connection, as when the network is gone. */
  offline: boolean;
  /** While set, TigerSync answers 503, so marks made meanwhile wait on this device. */
  tigerSyncDown: boolean;
  /** While set, the school calendar file waits for this promise before it is sent. */
  holdCalendar?: Promise<void>;
  holdGreeting?: Promise<void>;
}

function recorded(servers: Servers, respond: RequestListener): RequestListener {
  return (request, response) => {
    const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    // The certificate pin document follows school connections on its own schedule, not a refresh.
    if (!path.startsWith("/.well-known/")) {
      const entry = { at: Date.now(), method: request.method, path };
      servers.requests.push(entry);
      if (entry.method !== "GET" || path !== "/v4/app-home") servers.settlingRequests.push(entry);
    }
    if (servers.offline) return request.socket.destroy();
    return respond(request, response);
  };
}

/** The school: Moodle, course selection and the school calendar page with this year's calendar file. */
function fakeSchool(servers: Servers): RequestListener {
  const moodle = fakeAssignmentSchool();
  return recorded(servers, async (request, response) => {
    if (request.url === "/QueryCourse/api//courses") {
      return response.end(JSON.stringify([{ Semester: "1142", CourseNo: "CS200001", CourseName: "Networks", Node: "M3" }]));
    }
    if (request.url === calendarPage) {
      const [year, month] = new Intl.DateTimeFormat("sv-SE", {
        year: "numeric", month: "2-digit", timeZone: "Asia/Taipei",
      }).format().split("-").map(Number);
      const schoolYear = year - (month >= 8 ? 1911 : 1912);
      return response.writeHead(200, { "content-type": "text/html" })
        .end(`<a href="..${calendarFile}">${schoolYear} Calendar</a>`);
    }
    if (request.url === calendarFile) {
      await servers.holdCalendar;
      return response.writeHead(200, { "content-type": "application/octet-stream" }).end([
        "BEGIN:VCALENDAR", "VERSION:2.0",
        "BEGIN:VEVENT", "UID:registration", "SUMMARY:Registration", "DTSTART;VALUE=DATE:20270203",
        "DTEND;VALUE=DATE:20270205", "END:VEVENT",
        "END:VCALENDAR",
      ].join("\r\n"));
    }
    return moodle(request, response);
  });
}

/** The TigerDuck server: TigerSync, bulletins, course changes and the academic calendar. */
function fakeBackend(servers: Servers): RequestListener {
  return recorded(servers, withFakeTigerDuckLogin(async (request, response) => {
    const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    if (path === "/v4/app-home") await servers.holdGreeting;
    const reply = (status: number, body: unknown) => {
      request.resume();
      response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    };
    if (path === "/links/ntust-calendar") {
      return response.writeHead(307, { location: `https://www.academic.ntust.edu.tw${calendarPage}` }).end();
    }
    if (path === "/v4/calendar/semesters") {
      return reply(200, { revision: 1, semesters: [{ code: "1142", start: "2026-02-01", end: "2026-07-31" }], holidays: [] });
    }
    if (path === "/v4/bulletins") {
      return reply(200, {
        items: [{
          id: 105, title: "Scholarship applications", title_clean: null, canonical_org: "student_affairs",
          summary: null, posted_at: "2026-11-26T00:00:00Z",
        }],
        next_cursor: null,
      });
    }
    if (!path.startsWith("/v4/sync") && !path.endsWith("/preferences") &&
      path !== "/v4/settings/schedule_display" && path !== "/v4/settings/pen_pals") return reply(404, {});
    if (servers.tigerSyncDown) return reply(503, { error: "fixture_unavailable" });
    if (path === "/v4/settings/schedule_display" || path === "/v4/settings/pen_pals") {
      // A never-written settings document (schedule_display #206, pen_pals #219) reads as
      // empty on the Mac backend: 404 with this error code, not a bare 404.
      return request.method === "PUT"
        ? reply(200, { revision: 1 }) : reply(404, { error: "settings_document_not_found" });
    }
    if (path.endsWith("/preferences")) return reply(200, {});
    if (path === "/v4/sync/revision") return reply(200, { revision: 1 });
    if (path === "/v4/sync") return reply(409, { error: "sync_revision_expired" });
    if (path === "/v4/sync/full") return reply(200, {
      current_revision: 1, roster_requests: [], courses: [], course_overrides: [], assignments: [], assignment_overrides: [],
    });
    if (path === "/v4/sync/courses/upload") return reply(200, { accepted_keys: [] });
    if (path === "/v4/sync/assignments/upload") return reply(200, { upserted: 1 });
    const override = path.match(/^\/v4\/sync\/assignments\/(\d+)\/override$/);
    if (override) return reply(200, { local_status: "locally_completed", applied: true, local_status_hlc: 2 });
    return reply(404, {});
  }));
}

function useFakeServers(
  { backendHandler, schoolHandler }: { backendHandler: { respond: RequestListener }; schoolHandler: { respond: RequestListener } },
) {
  const servers: Servers = { requests: [], settlingRequests: [], offline: false, tigerSyncDown: false };
  backendHandler.respond = fakeBackend(servers);
  schoolHandler.respond = fakeSchool(servers);
  return servers;
}

function syncStatus(page: Page) {
  return page.getByRole("button", { name: "Sync status" });
}

/** Signs in with TigerSync on and waits until everything the sign-in started has settled. */
async function signIn(page: Page, servers: Servers) {
  await expect(await signInToSchool(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Refresh", exact: true })).toBeEnabled();
  await expect(syncStatus(page)).toHaveCount(0);
  await quiet(servers.settlingRequests);
}

function pathsSince(servers: Servers, start: number) {
  return servers.requests.slice(start).map(({ path }) => path);
}

test("Ctrl+R on Home refreshes everything while the dot spins, without reloading the window", async ({
  page, backendHandler, schoolHandler,
}) => {
  const servers = useFakeServers({ backendHandler, schoolHandler });
  await signIn(page, servers);

  // A mark made while TigerSync is down waits on this device until the next sync sends it.
  servers.tigerSyncDown = true;
  await (await openAssignmentMenu(page, "Graph traversal")).getByRole("menuitem", { name: "Mark complete" }).click();
  await expect(syncStatus(page)).toHaveAccessibleDescription("Failed");
  await quiet(servers.settlingRequests);
  servers.tigerSyncDown = false;

  await page.evaluate(() => Reflect.set(window, "testBeforeRefresh", true));
  const calendar = Promise.withResolvers<void>();
  servers.holdCalendar = calendar.promise;
  const start = servers.requests.length;
  try {
    await page.keyboard.press("Control+R");
    await expect.poll(() => pathsSince(servers, start)).toEqual(expect.arrayContaining([
      // TigerSync: pulls what changed and sends the mark this device still holds.
      "/v4/sync/revision",
      "/v4/sync/assignments/11/override",
      // Moodle assignments, the current term's class table and the school calendar.
      "/webservice/rest/server.php",
      "/ChooseList/D01/D01",
      "/links/ntust-calendar",
      calendarFile,
      // Changes for the refreshed timetable, as the Mac app's refresh does.
      "/v4/calendar/course-changes",
    ]));
    await expect(page.getByRole("status", { name: "Sync status" })).toHaveAccessibleDescription("Syncing…");
  } finally {
    calendar.resolve();
  }
  await expect(page.getByRole("button", { name: "Refresh", exact: true })).toBeEnabled();
  await expect(syncStatus(page)).toHaveCount(0);
  expect(pathsSince(servers, start).filter((path) => path === "/v4/sync/assignments/11/override")).toHaveLength(1);
  expect(await page.evaluate(() => Reflect.get(window, "testBeforeRefresh"))).toBe(true);
});

test("Refresh stays disabled until the whole refresh ends, even when the greeting finishes last", async ({
  page, backendHandler, schoolHandler,
}) => {
  const servers = useFakeServers({ backendHandler, schoolHandler });
  await signIn(page, servers);
  const refresh = page.getByRole("button", { name: "Refresh", exact: true });
  const greeting = Promise.withResolvers<void>();
  servers.holdGreeting = greeting.promise;
  const start = servers.requests.length;
  try {
    await refresh.click();
    await expect.poll(() => pathsSince(servers, start)).toEqual(expect.arrayContaining([
      "/v4/app-home", "/v4/calendar/course-changes",
    ]));
    // The greeting doesn't show up in the sync status. A click now would only join the old refresh.
    await expect(page.getByRole("status", { name: "Sync status" })).toBeHidden();
    await expect(refresh).toBeDisabled();
  } finally {
    greeting.resolve();
  }
  await expect(refresh).toBeEnabled();
  const next = servers.requests.length;
  await page.keyboard.press("Control+r");
  await expect.poll(() => pathsSince(servers, next)).toContain("/ChooseList/D01/D01");
});

test("Ctrl+R on Announcements refreshes only the announcements", async ({ desktop, page, backendHandler, schoolHandler }) => {
  const servers = useFakeServers({ backendHandler, schoolHandler });
  await signIn(page, servers);
  await page.getByRole("navigation").getByRole("button", { name: "Announcements", exact: true }).click();
  await expect(page.getByRole("button", { name: /Scholarship applications/ })).toBeVisible();
  await quiet(servers.settlingRequests);
  // Another test window can return native focus without a DOM focus event.
  const focusTimes = await desktop.evaluateHandle(({ app }) => {
    const times: number[] = [];
    app.on("browser-window-focus", () => times.push(Date.now()));
    return times;
  });

  const start = servers.requests.length;
  await page.keyboard.press("Control+R");
  await expect.poll(() => pathsSince(servers, start)).toContain("/v4/bulletins");
  await quiet(servers.settlingRequests);
  const requests = servers.requests.slice(start);
  const focuses = await focusTimes.jsonValue();
  // A burst of focus events can share one greeting fetch. Don't reuse them for a later request.
  let lastGreeting = 0;
  const paths = requests.filter(({ at, method, path }) => {
    if (method !== "GET" || path !== "/v4/app-home") return true;
    const afterFocus = focuses.some(time => lastGreeting < time && time <= at);
    lastGreeting = at;
    return !afterFocus;
  }).map(({ path }) => path);
  expect([...new Set(paths)]).toEqual(["/v4/bulletins"]);
});

test("Ctrl+R without a network shows that there is no network", async ({ page, backendHandler, schoolHandler }) => {
  test.slow(); // Over 10 seconds of real time even on an idle computer.
  const servers = useFakeServers({ backendHandler, schoolHandler });
  await signIn(page, servers);
  servers.offline = true;
  await page.keyboard.press("Control+R");
  await expect(syncStatus(page)).toHaveAccessibleDescription("Failed", { timeout: 15_000 });
  await syncStatus(page).click();
  await expect(page.getByText(offlineMessage, { exact: true })).toBeVisible();
});
