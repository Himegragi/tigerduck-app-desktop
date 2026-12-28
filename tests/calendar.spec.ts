import type { RequestListener, ServerResponse } from "node:http";
import type { ElectronApplication, Page } from "@playwright/test";
import { changeEndpoint, otherBackend } from "./fixtures/backend-endpoint";
import { withDesktop } from "./fixtures/electron";
import { assignmentFilter, assignmentRow } from "./fixtures/home-assignments";
import { advanceMainClock } from "./fixtures/main-clock";
import { fakeAssignmentSchool } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { fakePassword, fakeStudentId, withFakeTigerDuckLogin } from "./fixtures/school-login";
import { openSettings, signOutInSettings } from "./fixtures/settings";
import { loginScreen, signInToSchool, skipStartupLogin } from "./fixtures/sign-in";
import { fakeEmptyTigerSync } from "./fixtures/tigersync";
import { quiet, switchAwayAndBack } from "./fixtures/window-return";

test.use({ systemLanguages: ["en-US"] });

const schoolEvent = "Registration, orientation";
const timedEvent = "Taipei morning lecture";
const holiday = "Campus holiday";
const calendarPage = "/p/404-1048-78935.php";
const calendarFile = "/var/file/48/1048/img/calendar.ics";
const assignmentSchool = fakeAssignmentSchool({
  selectionTerm: "1152",
  enrollmentTerm: "1152",
  rosterCourse: "CS100001",
  graphDueAt: Date.parse("2027-02-04T18:00:00Z") / 1000,
});

const schoolCalendar: RequestListener = (request, response) => {
  if (request.url === calendarPage) {
    const [year, month] = new Intl.DateTimeFormat("sv-SE", {
      year: "numeric", month: "2-digit", timeZone: "Asia/Taipei",
    }).format().split("-").map(Number);
    const schoolYear = year - (month >= 8 ? 1911 : 1912);
    response.writeHead(200, { "content-type": "text/html" }).end(
      `<a href="../var/file/48/1048/img/old.ics">${schoolYear - 1} Calendar</a>` +
      `<a href="..${calendarFile}"><span>${schoolYear}</span> Calendar</a>`,
    );
    return;
  }
  if (request.url === calendarFile) {
    response.writeHead(200, { "content-type": "application/octet-stream" }).end([
      "BEGIN:VCALENDAR", "VERSION:2.0",
      "BEGIN:VEVENT", "UID:registration", "SUMMARY;LANGUAGE=en:Registration\\,",
      "  orientation", "DTSTART;VALUE=DATE:20270203", "DTEND;VALUE=DATE:20270205",
      "END:VEVENT",
      "BEGIN:VEVENT", "UID:lecture", `SUMMARY:${timedEvent}`,
      "DTSTART;TZID=America/New_York:20270204T200000",
      "DTEND:20270205T020000Z", "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n"));
    return;
  }
  // The class table, which the calendar's status dot also covers.
  if (request.url === "/QueryCourse/api//courses") {
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify([
      { CourseNo: "CS100001", Semester: "1152", CourseName: "Algorithms", Node: "M1", ClassRoomNo: "TR-501" },
    ]));
    return;
  }
  void assignmentSchool(request, response);
};

const schoolCalendarWithMoodleOffline: RequestListener = (request, response) => {
  if (request.url?.startsWith("/webservice/rest/server.php?")) request.socket.destroy();
  else schoolCalendar(request, response);
};

const academicCalendar = holidayFeed();

function holidayFeed(name = holiday): RequestListener {
  return (request, response) => {
    if (request.url === "/links/ntust-calendar") {
      response.writeHead(307, { location: `https://www.academic.ntust.edu.tw${calendarPage}` }).end();
    } else if (request.url === "/v4/calendar/semesters") {
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
        revision: 1,
        semesters: [{ code: "1152", start: "2027-02-01", end: "2027-07-31" }],
        holidays: [{ id: 1, name_zh: "校園假日", name_en: name, start: "2027-02-04", end: "2027-02-05" }],
      }));
    } else {
      response.writeHead(404).end();
    }
  };
}

/** Replaces the system browser so the test sees which pages the app hands to it. */
async function recordOpenedUrls(desktop: ElectronApplication) {
  await desktop.evaluate(({ shell }) => {
    const opened: string[] = [];
    Reflect.set(shell, "testOpenedUrls", opened);
    shell.openExternal = async (url) => { opened.push(url); };
  });
}

function openedUrls(desktop: ElectronApplication) {
  return desktop.evaluate(({ shell }) => Reflect.get(shell, "testOpenedUrls") as string[]);
}

async function openCalendar(page: Page) {
  await page.clock.setFixedTime(new Date("2027-01-15T02:00:00Z"));
  await skipStartupLogin(page, "Skip for now");
  await page.getByRole("button", { name: "Calendar", exact: true }).click();
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await signInToSchool(page);
}

const offlineMessage = "Unable to connect. Please check your network connection.";

test("school calendar keeps its events through 1, 3 and 5 second retry waits and refresh can end a wait", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = withFakeTigerDuckLogin(academicCalendar);
  let failure = false;
  let attempts = 0;
  schoolHandler.respond = (request, response) => {
    if (request.url === calendarFile) {
      attempts++;
      if (failure) return response.writeHead(503).end();
    }
    return schoolCalendar(request, response);
  };

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await openCalendar(page);
    await page.getByRole("button", { name: "Next month" }).click();
    await page.getByRole("button", { name: /February 3, 2027/ }).click();
    const event = page.getByText(schoolEvent, { exact: true });
    const refresh = page.getByRole("button", { name: "Refresh", exact: true });
    const progress = page.getByRole("status", { name: "Sync status", exact: true });
    const alert = page.getByRole("alert").filter({ hasText: /server response/i });
    await expect(event).toBeVisible();
    await expect(refresh).toBeEnabled();

    failure = true;
    await refresh.click();
    for (const [index, delay] of [1000, 3000, 5000].entries()) {
      await expect.poll(() => attempts).toBe(2 + index);
      await expect(progress).toHaveAccessibleDescription("Syncing…");
      await expect(page.getByRole("button", { name: "Sync status", exact: true })).toHaveCount(0);
      await expect(refresh).toBeEnabled();
      await expect(alert).toBeHidden();
      await expect(event).toBeVisible();
      await advanceMainClock(desktop, delay - 1);
      expect(attempts).toBe(2 + index);
      await advanceMainClock(desktop, 1);
    }
    await expect.poll(() => attempts).toBe(5);
    await expect(alert).toBeVisible();
    await expect(event).toBeVisible();

    await refresh.click();
    await expect.poll(() => attempts).toBe(6);
    await expect(refresh).toBeEnabled();
    failure = false;
    await refresh.click();
    await expect.poll(() => attempts).toBe(7);
    await expect(alert).toBeHidden();
    await expect(event).toHaveCount(1);
    await advanceMainClock(desktop, 9_000);
    expect(attempts).toBe(7);

    await desktop.evaluate(({ net }) => { net.isOnline = () => false; });
    await refresh.click();
    await expect(progress).toHaveAccessibleDescription("Syncing…");
    await expect(refresh).toBeEnabled();
    await expect(event).toBeVisible();
    expect(attempts).toBe(7);
    await desktop.evaluate(({ net }) => { net.isOnline = () => true; });
    await advanceMainClock(desktop, 1000);
    await expect.poll(() => attempts).toBe(8);
  }, testInfo, { ...desktopOptions, mainClockStartsAt: Date.UTC(2027, 0, 15) });
});

for (const transition of ["sign out", "switch backend"] as const) {
  test(`leaving the account via ${transition} cancels calendar and TigerSync retry waits`, async ({
    desktopOptions, backendHandler, schoolHandler,
  }, testInfo) => {
    await using nextBackend = await otherBackend();
    let failure = false;
    let calendarAttempts = 0;
    let fullAttempts = 0;
    const backend = fakeEmptyTigerSync({}, academicCalendar);
    backendHandler.respond = (request, response) => {
      if (request.url === "/v4/sync/full") {
        fullAttempts++;
        if (failure) return response.writeHead(503).end();
      }
      if (failure && request.url === "/v4/sync/revision") {
        return response.writeHead(200, { "content-type": "application/json" }).end('{"revision":2}');
      }
      if (request.url?.startsWith("/v4/sync?")) {
        return response.writeHead(409, { "content-type": "application/json" }).end('{"error":"sync_revision_expired"}');
      }
      return backend(request, response);
    };
    schoolHandler.respond = (request, response) => {
      if (request.url === calendarFile) {
        calendarAttempts++;
        if (failure) return response.writeHead(503).end();
      }
      return schoolCalendar(request, response);
    };

    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      await openCalendar(page);
      await page.getByRole("button", { name: "Next month" }).click();
      await page.getByRole("button", { name: /February 3, 2027/ }).click();
      await expect(page.getByText(schoolEvent, { exact: true })).toBeVisible();
      const refresh = page.getByRole("button", { name: "Refresh", exact: true });
      await expect(refresh).toBeEnabled();
      const initialCalendar = calendarAttempts;
      const initialFull = fullAttempts;
      failure = true;
      await refresh.click();
      await expect.poll(() => calendarAttempts).toBe(initialCalendar + 1);
      await expect.poll(() => fullAttempts).toBe(initialFull + 1);
      const progress = page.getByRole("status", { name: "Sync status", exact: true });
      await expect(progress).toHaveAccessibleDescription("Syncing…");
      await expect(refresh).toBeEnabled();

      if (transition === "sign out") {
        await signOutInSettings(desktop, page);
      } else {
        const settings = await openSettings(desktop, page, "other");
        await changeEndpoint(settings, nextBackend.origin);
      }
      await expect(await loginScreen(page)).toBeVisible();
      await advanceMainClock(desktop, 9000);
      expect(calendarAttempts).toBe(initialCalendar + 1);
      expect(fullAttempts).toBe(initialFull + 1);
      expect(nextBackend.paths.filter((path) => path.startsWith("/v4/sync"))).toEqual([]);
    }, testInfo, { ...desktopOptions, mainClockStartsAt: Date.UTC(2027, 0, 15) });
  });
}

/** Like the Mac app, "no network" shows in the status dot's details. */
async function expectOffline(page: Page) {
  await page.getByRole("button", { name: "Sync status" }).click();
  // The Moodle refresh can still be working through its nine seconds of retry waits.
  await expect(page.getByText(offlineMessage, { exact: true })).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press("Escape");
}

test("the calendar shows school events and holidays on their Taipei dates", async ({
  page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = schoolCalendar;
  backendHandler.respond = withFakeTigerDuckLogin(academicCalendar);
  await openCalendar(page);

  await expect(page.getByRole("heading", { name: "January 2027" })).toBeVisible();
  await page.getByRole("button", { name: "Next month" }).click();
  await expect(page.getByRole("heading", { name: "February 2027" })).toBeVisible();
  await page.getByRole("button", { name: /February 1, 2027/ }).click();
  await expect(page.getByText("Start of 115-2")).toBeVisible();
  await page.getByRole("button", { name: /February 3, 2027/ }).click();
  await expect(page.getByText(schoolEvent)).toBeVisible();
  await expect(page.getByText(holiday)).toHaveCount(0);

  await page.getByRole("button", { name: /February 4, 2027/ }).click();
  await expect(page.getByText(schoolEvent)).toBeVisible();
  await expect(page.getByText(holiday)).toBeVisible();

  await page.getByRole("button", { name: /February 5, 2027/ }).click();
  await expect(page.getByText(schoolEvent)).toHaveCount(0);
  await expect(page.getByText(holiday)).toBeVisible();
  await expect(page.getByText(timedEvent)).toBeVisible();

  await page.getByRole("button", { name: "Previous month" }).click();
  await expect(page.getByRole("heading", { name: "January 2027" })).toBeVisible();
  await page.getByRole("button", { name: "Next month" }).click();
  await page.getByRole("button", { name: "Today" }).click();
  await expect(page.getByRole("button", { name: /January 15, 2027/, pressed: true })).toBeVisible();
});

test("a Moodle deadline marks its Taipei date and opens its Moodle assignment page in the browser", async ({
  desktop, page, schoolHandler, backendHandler, schoolOrigin,
}) => {
  schoolHandler.respond = schoolCalendar;
  backendHandler.respond = fakeEmptyTigerSync({}, academicCalendar);
  await recordOpenedUrls(desktop);
  await openCalendar(page);

  await page.getByRole("button", { name: "Next month" }).click();
  await expect(page.getByRole("button", { name: "Refresh", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: /February 4, 2027/ }).click();
  await expect(page.getByText(holiday)).toBeVisible();
  await expect(page.getByRole("button", { name: /Graph traversal/ })).toHaveCount(0);

  const dueDay = page.getByRole("button", { name: /February 5, 2027/ });
  await expect(dueDay).toHaveAccessibleName(/February 5, 2027.*3 events/);
  await dueDay.click();
  const deadline = page.getByRole("button", { name: /Graph traversal/ });
  await expect(deadline).toContainText("Moodle");
  await deadline.click();

  await expect.poll(() => openedUrls(desktop)).toEqual([`${schoolOrigin}/mod/assign/view.php?id=1011`]);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Calendar");
  await expect(deadline).toBeVisible();
});

test("a partial Moodle connection loss applies the fresh grade and reports failure in Sync status", async ({
  page, schoolHandler, backendHandler,
}) => {
  const due = Date.parse("2027-02-04T18:00:00Z") / 1000;
  const participationAssignment = { id: 12, cmid: 1012, name: "Participation", duedate: due, nosubmissions: 1 };
  const droppedAssignmentStatuses = new Set<number>();
  const assignmentStatus = new Map<number, unknown>();
  const moodle = fakeAssignmentSchool({
    selectionTerm: "1152",
    enrollmentTerm: "1152",
    rosterCourse: "CS100001",
    graphDueAt: due,
    extraAlgorithmAssignments: [participationAssignment],
    droppedAssignmentStatuses,
    assignmentStatus,
  });
  schoolHandler.respond = (request, response) =>
    request.url?.startsWith("/webservice/") ? moodle(request, response) : schoolCalendar(request, response);
  backendHandler.respond = fakeEmptyTigerSync({}, academicCalendar);
  await openCalendar(page);
  const nav = page.getByRole("navigation");
  const status = page.getByRole("button", { name: "Sync status" });
  const refreshAlert = page.getByRole("alert").filter({ hasText: /Moodle · Couldn't refresh/ });
  const participation = assignmentRow(page, "Participation");
  await nav.getByRole("button", { name: "Home", exact: true }).click();
  await assignmentFilter(page, "All").click();
  await expect(participation).toBeVisible();
  await expect(participation).not.toContainText("Submitted");
  const refresh = page.getByRole("button", { name: "Refresh", exact: true });
  await expect(refresh).toBeEnabled();
  await expect(page.getByRole("status", { name: "Sync status" })).toHaveCount(0);
  await expect(status).toHaveCount(0);

  droppedAssignmentStatuses.add(11);
  assignmentStatus.set(12, { feedback: { gradefordisplay: "0 / 100" } });
  await refresh.click();
  await expect(participation).toContainText("Submitted");
  await expect(refreshAlert).toHaveCount(0);

  await nav.getByRole("button", { name: "Calendar", exact: true }).click();
  await page.getByRole("button", { name: "Next month" }).click();
  await page.getByRole("button", { name: /February 5, 2027/ }).click();
  const deadline = page.getByRole("button", { name: /Participation/ });
  await expect(deadline).toBeVisible();
  participationAssignment.duedate += 24 * 60 * 60;
  await refresh.click();
  await expect(refresh).toBeEnabled();
  await expect(deadline).toHaveCount(0);
  await page.getByRole("button", { name: /February 6, 2027/ }).click();
  await expect(deadline).toBeVisible();
  await expect(status).toHaveAccessibleDescription("Failed");
  await status.click();
  const details = page.getByRole("group", { name: "Sync status" });
  await expect(details.getByRole("term").first()).toHaveText("Moodle");
  await expect(details.getByRole("definition").first()).toHaveText("Failed");
  await expect(details.getByText(offlineMessage, { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(refreshAlert).toHaveCount(0);
});

test("a day with four kinds of events shows only the first three dots in the Mac order", async ({
  page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = schoolCalendar;
  backendHandler.respond = fakeEmptyTigerSync({}, (request, response) => {
    if (request.url !== "/v4/calendar/semesters") return academicCalendar(request, response);
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
      revision: 1,
      semesters: [{ code: "1152", start: "2027-02-05", end: "2027-07-31" }],
      holidays: [{ id: 1, name_zh: "校園假日", name_en: holiday, start: "2027-02-04", end: "2027-02-05" }],
    }));
  });
  await openCalendar(page);

  await page.getByRole("button", { name: "Next month" }).click();
  await expect(page.getByRole("button", { name: "Refresh", exact: true })).toBeEnabled();
  const busyDay = page.getByRole("button", { name: /February 5, 2027/ });
  await busyDay.click();
  const events = page.getByRole("region", { name: /February 5, 2027/ }).getByRole("listitem");
  await expect(events).toHaveCount(4);
  for (const kind of ["Moodle", "School", "Holiday", "Semester"]) {
    await expect(events.filter({ hasText: kind })).toHaveCount(1);
  }

  const dots = busyDay.locator(".calendar-marker");
  await expect(dots).toHaveCount(3);
  for (const [index, kind] of ["Moodle", "School", "Holiday"].entries()) {
    const colour = await events.filter({ hasText: kind }).locator(".calendar-marker")
      .evaluate((dot) => getComputedStyle(dot).backgroundColor);
    await expect(dots.nth(index)).toHaveCSS("background-color", colour);
  }
});

test("a cached deadline still opens its Moodle assignment page when Moodle is offline", async ({
  desktop, page, schoolHandler, backendHandler, schoolOrigin,
}) => {
  test.slow(); // Over 10 seconds of real time even on an idle computer.
  schoolHandler.respond = schoolCalendar;
  backendHandler.respond = fakeEmptyTigerSync({}, academicCalendar);
  await recordOpenedUrls(desktop);
  await openCalendar(page);
  // Refresh is enabled during a retry wait too, so only the deadline on screen says it has been read.
  await page.getByRole("button", { name: "Next month" }).click();
  await page.getByRole("button", { name: /February 5, 2027/ }).click();
  await expect(page.getByRole("button", { name: /Graph traversal/ })).toBeVisible();

  await page.getByRole("button", { name: "Announcements", exact: true }).click();
  schoolHandler.respond = schoolCalendarWithMoodleOffline;
  await page.getByRole("button", { name: "Calendar", exact: true }).click();

  await expectOffline(page);
  await page.getByRole("button", { name: "Next month" }).click();
  await page.getByRole("button", { name: /February 5, 2027/ }).click();
  await expect(page.getByText(timedEvent)).toBeVisible();
  await page.getByRole("button", { name: /Graph traversal/ }).click();
  await expect.poll(() => openedUrls(desktop)).toEqual([`${schoolOrigin}/mod/assign/view.php?id=1011`]);
});

test("the calendar restores saved public events and keeps them offline", async ({
  schoolHandler, backendHandler, schoolOrigin, backendOrigin, systemLanguages,
}, testInfo) => {
  test.slow(); // Over 10 seconds of real time even on an idle computer.
  schoolHandler.respond = schoolCalendar;
  backendHandler.respond = fakeEmptyTigerSync({}, academicCalendar);
  const options = {
    systemLanguages,
    testEndpoints: { school: schoolOrigin, backend: backendOrigin },
    testKeystore: "available" as const,
  };

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await openCalendar(page);
    await page.getByRole("button", { name: "Next month" }).click();
    await page.getByRole("button", { name: /February 4, 2027/ }).click();
    await expect(page.getByText(schoolEvent)).toBeVisible();
    await expect(page.getByRole("button", { name: "Refresh", exact: true })).toBeEnabled();
  }, testInfo, options);

  const pending = new Set<ServerResponse>();
  let offline = false;
  const unreachable: RequestListener = (request, response) => {
    if (offline) request.socket.destroy();
    else pending.add(response);
  };
  backendHandler.respond = withFakeTigerDuckLogin(unreachable);
  // Course selection is out of reach too, so the class table fails along with TigerSync.
  schoolHandler.respond = (request, response) => {
    if (/^\/(ChooseList|QueryCourse)\//.test(request.url ?? "")) unreachable(request, response);
    else schoolCalendar(request, response);
  };
  try {
    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      await page.clock.setFixedTime(new Date("2027-01-15T02:00:00Z"));
      await page.getByRole("button", { name: "Calendar", exact: true }).click();
      await page.getByRole("button", { name: "Next month" }).click();
      await page.getByRole("button", { name: /February 4, 2027/ }).click();
      const status = page.getByRole("button", { name: "Sync status" });
      const refresh = page.getByRole("button", { name: "Refresh", exact: true });
      const notice = page.getByText(offlineMessage, { exact: true });
      await expect(page.getByText(schoolEvent)).toBeVisible();
      await expect(page.getByText(holiday)).toBeVisible();
      await expect(refresh).toBeDisabled();
      await expect(page.getByRole("status", { name: "Sync status" })).toHaveAccessibleDescription("Syncing…");

      offline = true;
      for (const response of pending) response.destroy();
      await expect(status).toHaveAccessibleDescription("Failed", { timeout: 15_000 });
      await expect(refresh).toBeEnabled();
      await status.click();
      await expect(notice).toBeVisible();
      await expect(page.getByText(schoolEvent)).toBeVisible();
      await page.keyboard.press("Escape");

      // Refresh updates everything, so once every server answers again the dot is back to OK.
      backendHandler.respond = fakeEmptyTigerSync({}, holidayFeed("Rescheduled campus holiday"));
      schoolHandler.respond = schoolCalendar;
      await refresh.click();
      await expect(page.getByText("Rescheduled campus holiday", { exact: true })).toBeVisible();
      await expect(refresh).toBeEnabled();
      await expect(status).toHaveCount(0);
      await expect(notice).toHaveCount(0);
    }, testInfo, options);
  } finally {
    for (const response of pending) response.destroy();
  }
});

test("signing out preserves the public calendar and clears Moodle deadlines", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  test.slow(); // Over 10 seconds of real time even on an idle computer.
  schoolHandler.respond = schoolCalendar;
  backendHandler.respond = fakeEmptyTigerSync({}, academicCalendar);
  await openCalendar(page);
  await expect(page.getByRole("button", { name: "Refresh", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Next month" }).click();
  await page.getByRole("button", { name: /February 4, 2027/ }).click();
  await expect(page.getByText(schoolEvent)).toBeVisible();
  await expect(page.getByText(holiday)).toBeVisible();
  const dueDay = page.getByRole("button", { name: /February 5, 2027/ });
  const deadline = page.getByRole("button", { name: /Graph traversal/ });
  await dueDay.click();
  await expect(deadline).toBeVisible();

  const requested = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  backendHandler.respond = withFakeTigerDuckLogin((request, response) => {
    if (request.url !== "/v4/calendar/semesters") return academicCalendar(request, response);
    requested.resolve();
    void release.promise.then(() => academicCalendar(request, response));
  });
  const pendingRefresh = page.evaluate(() => window.tigerDuck.refreshCalendar());
  try {
    await requested.promise;
    await signOutInSettings(desktop, page);
    await expect(await loginScreen(page)).toBeVisible();
  } finally {
    release.resolve();
    // Wait for the old session's response before testing the new session's offline state.
    await expect(pendingRefresh).resolves.toMatchObject({ ok: false });
  }

  backendHandler.respond = withFakeTigerDuckLogin((request) => request.destroy());
  schoolHandler.respond = schoolCalendarWithMoodleOffline;
  await openCalendar(page);
  await expect(page.getByRole("button", { name: "Refresh", exact: true })).toBeEnabled();
  await expectOffline(page);
  await page.getByRole("button", { name: "Next month" }).click();
  await page.getByRole("button", { name: /February 4, 2027/ }).click();
  await expect(page.getByText(schoolEvent)).toBeVisible();
  await expect(page.getByText(holiday)).toBeVisible();
  await dueDay.click();
  await expect(deadline).toHaveCount(0);
});

test("Moodle expiry asks for the school password again when the keystore is unavailable", async ({
  backendHandler, backendOrigin, schoolHandler, schoolOrigin, systemLanguages,
}, testInfo) => {
  schoolHandler.respond = schoolCalendar;
  backendHandler.respond = withFakeTigerDuckLogin(academicCalendar);
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await openCalendar(page);
    await page.getByRole("button", { name: "Next month" }).click();
    const deadline = page.getByRole("button", { name: /Graph traversal/ });
    await page.getByRole("button", { name: /February 5, 2027/ }).click();
    await expect(deadline).toBeVisible();

    const moodle = fakeAssignmentSchool({
      selectionTerm: "1152", enrollmentTerm: "1152", rosterCourse: "CS100001",
      graphDueAt: Date.parse("2027-02-05T18:00:00Z") / 1000,
      webserviceToken: "fixture-replacement-token",
    });
    // Moodle now only accepts the token a fresh school sign-in hands out.
    schoolHandler.respond = (request, response) => request.url === calendarPage || request.url === calendarFile
      ? schoolCalendar(request, response) : moodle(request, response);
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    const prompt = page.getByRole("alert").filter({ hasText: "Session expired" });
    const signInAgain = prompt.getByRole("button", { name: "Sign in again", exact: true });
    await signInAgain.click();

    const login = await loginScreen(page);
    await expect(login.getByLabel("Student ID", { exact: true })).toHaveValue(fakeStudentId);
    await login.getByLabel("Password", { exact: true }).fill(fakePassword);
    await login.getByRole("button", { name: "Sign in", exact: true }).click();

    await expect(login).toHaveCount(0);
    await page.getByRole("button", { name: "Next month" }).click();
    await page.getByRole("button", { name: /February 6, 2027/ }).click();
    await expect(deadline).toBeVisible();
    await expect(prompt).toHaveCount(0);
  }, testInfo, {
    systemLanguages,
    testEndpoints: { school: schoolOrigin, backend: backendOrigin },
    testKeystore: "unavailable",
  });
});

test("returning to the calendar refreshes Moodle deadlines at most once a minute", async ({
  page, schoolHandler, backendHandler,
}) => {
  const moodleRequests: { at: number }[] = [];
  let moodle = assignmentSchool;
  schoolHandler.respond = (request, response) => {
    if (!request.url?.startsWith("/webservice/")) return schoolCalendar(request, response);
    moodleRequests.push({ at: Date.now() });
    return moodle(request, response);
  };
  backendHandler.respond = withFakeTigerDuckLogin(academicCalendar);
  await openCalendar(page);
  await page.getByRole("button", { name: "Next month" }).click();
  const deadline = page.getByRole("button", { name: /Graph traversal/ });
  await page.getByRole("button", { name: /February 5, 2027/ }).click();
  await expect(deadline).toBeVisible();
  await quiet(moodleRequests);
  const fetched = moodleRequests.length;

  moodle = fakeAssignmentSchool({
    selectionTerm: "1152", enrollmentTerm: "1152", rosterCourse: "CS100001",
    graphDueAt: Date.parse("2027-02-05T18:00:00Z") / 1000,
  });
  await page.clock.setFixedTime(new Date("2027-01-15T02:00:30Z"));
  await switchAwayAndBack(page);
  await quiet(moodleRequests);
  expect(moodleRequests).toHaveLength(fetched);

  await page.clock.setFixedTime(new Date("2027-01-15T02:01:00Z"));
  await switchAwayAndBack(page);
  await expect(deadline).toHaveCount(0);
  await page.getByRole("button", { name: /February 6, 2027/ }).click();
  await expect(deadline).toBeVisible();
});
