import type { Page } from "@playwright/test";
import { stat } from "node:fs/promises";
import type { RequestListener } from "node:http";
import { desktopProfilePath, withDesktop } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";
import { fakePassword, fakeSchoolLogin, fakeStudentId, withFakeTigerDuckLogin } from "./fixtures/school-login";
import { switchAwayAndBack } from "./fixtures/window-return";

test.use({ systemLanguages: ["en-US"] });

const courseNo = "CS1234567";
const semester = "1232";
const offlineMessage = "Unable to connect. Please check your network connection.";

test.beforeEach(({ backendHandler }) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
});

function fakeTimetable(
  courseName: string,
  options: { term?: string; closed?: boolean; overlap?: boolean; selectionCookie?: string } = {},
): RequestListener {
  const term = options.term ?? semester;
  const overlappingCourse = "CS2345678";
  const selectionCookie = options.selectionCookie ?? "selection=yes";
  const login = fakeSchoolLogin();
  return async (request, response) => {
    const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    if (path === "/course-callback") {
      response.setHeader("Set-Cookie", `${selectionCookie}; Path=/; Secure; HttpOnly`);
    }
    if (path === "/ChooseList/D01/D01") {
      if (request.headers.cookie !== selectionCookie) {
        return response.writeHead(302, {
          location: "https://ssoam2.ntust.edu.tw/account/login?service=courses",
        }).end();
      }
      return response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`
        <table><tr><th>Course number</th></tr>
        <tr><td>${courseNo}</td><td>Selected</td></tr>
        ${options.overlap ? `<tr><td>${overlappingCourse}</td><td>Selected</td></tr>` : ""}
        </table>
      `);
    }
    if (path === "/QueryCourse/api/semestersinfo" && request.method === "GET") {
      return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify([
        { Semester: "1241", LoginEnable: false },
        { Semester: "unrecognized", LoginEnable: true },
        { Semester: term, LoginEnable: !options.closed },
        { Semester: "1222", LoginEnable: !options.closed },
      ]));
    }
    if (path === "/QueryCourse/api//courses" && request.method === "POST") {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
      if (options.overlap && body.CourseNo === overlappingCourse) {
        return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify([
          { Semester: term, CourseNo: overlappingCourse, CourseName: "Networks", Node: "M2", ClassRoomNo: "TR-101" },
        ]));
      }
      if (request.headers["content-type"] !== "application/json" ||
          body.Semester !== term || body.CourseNo !== courseNo || body.Language !== "en" ||
          body.OnleyNTUST !== 0) {
        return response.writeHead(400).end();
      }
      const rows = [
        { Semester: "1241", CourseNo: courseNo, CourseName: "Other semester", Node: "M1", ClassRoomNo: "IB-999" },
        { Semester: term, CourseNo: courseNo, CourseName: courseName, Node: "M1, M2", ClassRoomNo: "IB-301" },
        { Semester: term, CourseNo: courseNo, CourseName: courseName, Node: "X2, U2", ClassRoomNo: "TR-202" },
      ];
      return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(rows));
    }
    return login(request, response);
  };
}

async function signIn(page: Page) {
  const dialog = page.getByRole("dialog", { name: "Sign in to school system" });
  await dialog.getByLabel("Student ID", { exact: true }).fill(fakeStudentId);
  await dialog.getByLabel("Password", { exact: true }).fill(fakePassword);
  await dialog.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

test("the selected semester's school roster appears in the weekly timetable", async ({ page, schoolHandler }) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  await signIn(page);

  const table = page.getByRole("table", { name: "Class table" });
  await expect(table.getByRole("columnheader")).toHaveText(["Time", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
  const morning = table.getByRole("row").filter({ hasText: "08:10" });
  await expect(morning.getByRole("cell").first()).toContainText("Software Engineering");
  await expect(morning.getByRole("cell").first()).toContainText("IB-301");
  const nextPeriod = table.getByRole("row").filter({ hasText: "09:10" });
  await expect(nextPeriod.getByRole("cell").nth(5)).toContainText("TR-202");
  await expect(nextPeriod.getByRole("cell").nth(6)).toContainText("TR-202");
  await expect(table.getByText("Other semester")).toHaveCount(0);
});

test("refreshing the timetable after course selection expires signs in again and updates the roster", async ({
  backendOrigin, schoolHandler, schoolOrigin, systemLanguages,
}, testInfo) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await signIn(page);
    const table = page.getByRole("table", { name: "Class table" });
    await expect(table.getByText("Software Engineering").first()).toBeVisible();

    schoolHandler.respond = fakeTimetable("Distributed Systems", { selectionCookie: "selection=renewed" });
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await expect(table.getByText("Distributed Systems").first()).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }, testInfo, {
    systemLanguages,
    testEndpoints: { school: schoolOrigin, backend: backendOrigin },
    testKeystore: "available",
  });
});

test("an expired timetable prompts for the school password again when the keystore is unavailable", async ({
  backendOrigin, schoolHandler, schoolOrigin, systemLanguages,
}, testInfo) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await signIn(page);
    const table = page.getByRole("table", { name: "Class table" });
    const cachedCourse = table.getByText("Software Engineering").first();
    await expect(cachedCourse).toBeVisible();

    schoolHandler.respond = fakeTimetable("Distributed Systems", { selectionCookie: "selection=renewed" });
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    const prompt = page.getByRole("alert").filter({ hasText: "Session expired" });
    await expect(prompt).toBeVisible();
    await expect(cachedCourse).toBeVisible();
    await prompt.getByRole("button", { name: "Sign in again", exact: true }).click();

    const dialog = page.getByRole("dialog", { name: "Sign in to school system" });
    await expect(dialog.getByLabel("Student ID", { exact: true })).toHaveValue(fakeStudentId);
    const password = dialog.getByLabel("Password", { exact: true });
    await expect(password).toBeFocused();
    await expect(password).toHaveValue("");
    await password.fill(fakePassword);
    await dialog.getByRole("button", { name: "Sign in", exact: true }).click();

    await expect(table.getByText("Distributed Systems").first()).toBeVisible();
    await expect(prompt).toHaveCount(0);
    await expect(stat(desktopProfilePath(testInfo, "school-credentials.json")))
      .rejects.toMatchObject({ code: "ENOENT" });
  }, testInfo, {
    systemLanguages,
    testEndpoints: { school: schoolOrigin, backend: backendOrigin },
    testKeystore: "unavailable",
  });
});

test("the saved timetable stays visible during an offline refresh and can be refreshed after reconnecting", async ({
  page, schoolHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  await signIn(page);
  const table = page.getByRole("table", { name: "Class table" });
  await expect(table.getByText("Software Engineering").first()).toBeVisible();
  const status = page.getByRole("button", { name: "Sync status" });
  const refresh = page.getByRole("button", { name: "Refresh", exact: true });
  const oldAge = page.getByText("2 min ago", { exact: true });
  await expect(status).toHaveAccessibleDescription("OK");
  await page.clock.setFixedTime(Date.now() + 150_000);

  let failRosterRequest: (() => void) | undefined;
  const live = schoolHandler.respond;
  schoolHandler.respond = (request, response) => {
    if (request.url === "/ChooseList/D01/D01") {
      failRosterRequest = () => request.destroy();
      return;
    }
    return live(request, response);
  };
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Class table", exact: true }).click();
  try {
    await expect.poll(() => Boolean(failRosterRequest)).toBe(true);
    await expect(table.getByText("Software Engineering").first()).toBeVisible();
    await expect(refresh).toBeDisabled();
    await status.click();
    await expect(oldAge).toBeVisible();
  } finally {
    failRosterRequest?.();
  }
  await expect(page.getByRole("alert")).toHaveText(offlineMessage);
  await expect(table.getByText("Software Engineering").first()).toBeVisible();
  await expect(status).toHaveAccessibleDescription("Failed");
  await expect(oldAge).toBeVisible();
  await page.keyboard.press("Escape");

  schoolHandler.respond = fakeTimetable("Distributed Systems", { closed: true });
  await page.clock.setFixedTime(new Date());
  await refresh.click();
  await expect(table.getByText("Distributed Systems").first()).toBeVisible();
  await expect(status).toHaveAccessibleDescription("OK");
  await status.click();
  await expect(page.getByText("Just now", { exact: true })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("without an open or remembered selection term, the latest started academic term supplies the roster term", async ({
  page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Distributed Systems", { term: "113H", closed: true });
  backendHandler.respond = withFakeTigerDuckLogin((request, response) => {
    if (request.url !== "/v4/calendar/semesters") return response.writeHead(404).end();
    return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
      semesters: [
        { code: "1751", start: "2086-09-01", end: "2087-01-18" },
        { code: "113H", start: "2025-07-01", end: "2025-08-19" },
        { code: "1132", start: "2025-02-17", end: "2025-06-20" },
      ],
      holidays: [],
    }));
  });
  await signIn(page);
  await expect(page.getByText("Semester 113H", { exact: true })).toBeVisible();
  await expect(page.getByRole("table", { name: "Class table" }).getByText("Distributed Systems").first()).toBeVisible();
});

test("a fresh app process restores the saved roster for the signed-in student when selection is offline", async ({
  backendOrigin, schoolOrigin, schoolHandler,
}, testInfo) => {
  const options = {
    systemLanguages: ["en-US"],
    testEndpoints: { backend: backendOrigin, school: schoolOrigin },
    testKeystore: "available" as const,
  };
  const live = fakeTimetable("Software Engineering");
  schoolHandler.respond = live;
  const getCourse = (page: Page) => page.getByRole("table", { name: "Class table" })
    .getByText("Software Engineering").first();

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await signIn(page);
    await expect(getCourse(page)).toBeVisible();
  }, testInfo, options);

  schoolHandler.respond = (request, response) => {
    if (request.url === "/ChooseList/D01/D01") return request.destroy();
    return live(request, response);
  };
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(page.getByText(offlineMessage, { exact: true })).toBeVisible();
    await expect(getCourse(page)).toBeVisible();
  }, testInfo, options);
});

test("signing out clears the timetable and its last successful update", async ({ page, schoolHandler }) => {
  const live = fakeTimetable("Software Engineering");
  schoolHandler.respond = live;
  await signIn(page);
  const status = page.getByRole("button", { name: "Sync status" });
  await expect(status).toHaveAccessibleDescription("OK");
  await expect(page.getByText("Software Engineering").first()).toBeVisible();

  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  schoolHandler.respond = (request, response) => {
    if (request.url === "/ChooseList/D01/D01") return request.destroy();
    return live(request, response);
  };

  await signIn(page);
  await expect(page.getByRole("alert")).toHaveText(offlineMessage);
  await expect(page.getByRole("table", { name: "Class table" })).toHaveCount(0);
  await status.click();
  await expect(page.getByText("Never updated", { exact: true })).toBeVisible();
});

test("the upcoming cancelled class stays on the timetable without its room", async ({
  page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  backendHandler.respond = withFakeTigerDuckLogin((request, response) => {
    if (request.url !== "/v4/calendar/course-changes") return response.writeHead(404).end();
    return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
      term: semester,
      changes: [
        { id: 1, course_no: courseNo, kind: "cancelled", periods: null, class_days: ["2026-07-20"] },
      ],
    }));
  });
  await page.clock.setFixedTime(new Date("2026-07-19T17:00:00Z"));
  await signIn(page);

  const table = page.getByRole("table", { name: "Class table" });
  const monday = table.getByRole("row").filter({ hasText: "08:10" }).getByRole("cell").first();
  await expect(monday).toContainText("Cancelled");
  await expect(monday).toContainText("Software Engineering");
  await expect(monday).not.toContainText("IB-301");
  await expect(table.getByRole("row").filter({ hasText: "09:10" }).getByRole("cell").nth(6))
    .toContainText("TR-202");
});

test("returning to the window shows a class cancelled in the meantime", async ({
  page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  let changes: unknown[] = [];
  backendHandler.respond = withFakeTigerDuckLogin((request, response) => {
    if (request.url !== "/v4/calendar/course-changes") return response.writeHead(404).end();
    return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ term: semester, changes }));
  });
  await page.clock.setFixedTime(new Date("2026-07-19T17:00:00Z"));
  await signIn(page);
  const monday = page.getByRole("table", { name: "Class table" })
    .getByRole("row").filter({ hasText: "08:10" }).getByRole("cell").first();
  await expect(monday).toContainText("IB-301");

  changes = [{ id: 1, course_no: courseNo, kind: "cancelled", periods: null, class_days: ["2026-07-20"] }];
  await switchAwayAndBack(page);
  await expect(monday).toContainText("Cancelled");
  await expect(monday).not.toContainText("IB-301");
});

test("the timetable resolves overlapping room, time, assessment, online and note changes for the next Taipei occurrence", async ({
  page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  backendHandler.respond = withFakeTigerDuckLogin((request, response) => {
    if (request.url !== "/v4/calendar/course-changes") return response.writeHead(404).end();
    const monday = { course_no: courseNo, class_days: ["2026-07-20"] };
    const saturday = { course_no: courseNo, class_days: ["2026-07-25"] };
    return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
      term: semester,
      changes: [
        { ...monday, id: 1, kind: "room", room: "IB-401", periods: null },
        { ...monday, id: 8, kind: "room", room: "IB-502", periods: ["2"] },
        { ...monday, id: 9, kind: "room", room: "IB-999", periods: ["3"] },
        { ...monday, id: 10, kind: "cancelled", periods: ["1"] },
        { ...monday, id: 11, kind: "start", start: "08:30", periods: ["2"] },
        { ...monday, id: 12, kind: "end", end: "09:45", periods: null },
        { ...monday, id: 13, kind: "assessment", note_zh: "錯誤評量", note_en: "Wrong exam", periods: ["1"] },
        { ...monday, id: 14, kind: "assessment", note_zh: "期中考", note_en: "Midterm exam", periods: ["2"] },
        { ...monday, id: 15, kind: "note", note_zh: "請帶計算機", note_en: "Bring a calculator", periods: null },
        { ...saturday, id: 16, kind: "room", room: "TR-303", periods: null },
        { ...saturday, id: 17, kind: "online", periods: ["2"] },
        { ...saturday, id: 18, kind: "online", periods: [], note_zh: "Wrong online class" },
        { ...saturday, id: 19, kind: "start", start: "10:15", periods: null },
        { ...saturday, id: 20, kind: "end", end: "09:45", periods: null },
        { ...monday, id: 21, kind: "cancelled", class_days: ["2026-07-19", "2026-08-02"] },
      ],
    }));
  });
  await page.clock.setFixedTime(new Date("2026-07-19T17:00:00Z"));
  await signIn(page);

  const table = page.getByRole("table", { name: "Class table" });
  const monday = table.getByRole("row").filter({ hasText: "08:10" }).getByRole("cell").first();
  await expect(monday).toContainText("IB-502");
  await expect(monday).toContainText("08:30–09:45");
  await expect(monday).toContainText("Assessment");
  await expect(monday).not.toContainText(/Cancelled|IB-301|IB-401|IB-999/);
  await monday.getByText("Course changes", { exact: true }).click();
  await expect(monday.getByText("Bring a calculator")).toBeVisible();
  await expect(monday.getByText("Midterm exam")).toBeVisible();
  await expect(monday.getByText("Wrong exam")).toHaveCount(0);
  const editor = page.getByRole("dialog", { name: "Rename" });
  await expect(editor).toBeHidden();
  await monday.getByRole("button", { name: /Software Engineering/ }).click();
  await expect(editor.getByText("Default: Software Engineering")).toBeVisible();
  await editor.getByLabel("Course name").fill("Software Lab");
  await editor.getByLabel("Custom color").fill("#da5514");
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(monday.getByRole("button", { name: /Software Lab.*Assessment.*IB-502/ }))
    .toHaveCSS("border-inline-start-color", "rgb(218, 85, 20)");
  await expect(monday.getByText("Midterm exam")).toBeVisible();

  const periodTwo = table.getByRole("row").filter({ hasText: "09:10" }).getByRole("cell");
  await expect(periodTwo.nth(5)).toContainText("Online");
  await expect(periodTwo.nth(5)).not.toContainText(/TR-303|TR-202|10:15|09:45/);
  await expect(periodTwo.nth(6)).toContainText("TR-202");
  await expect(periodTwo.nth(6)).not.toContainText("Cancelled");
});

test("saved course changes remain available offline and disappear when the current feed replaces them", async ({
  backendOrigin, schoolOrigin, backendHandler, schoolHandler,
}, testInfo) => {
  const options = {
    systemLanguages: ["en-US"],
    testEndpoints: { backend: backendOrigin, school: schoolOrigin },
    testKeystore: "unavailable" as const,
  };
  const etag = 'W/"first-feed"';
  const path = "/v4/calendar/course-changes";
  const monday = (page: Page) => page.getByRole("table", { name: "Class table" })
    .getByRole("row").filter({ hasText: "08:10" }).getByRole("cell").first();
  schoolHandler.respond = fakeTimetable("Software Engineering");
  backendHandler.respond = withFakeTigerDuckLogin((request, response) => {
    if (request.url !== path || request.headers.authorization) return response.writeHead(404).end();
    return response.writeHead(200, { "content-type": "application/json", etag }).end(JSON.stringify({
      term: semester,
      changes: [{ id: 1, course_no: courseNo, kind: "room", room: "IB-502", class_days: ["2026-07-20"] }],
    }));
  });

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await page.clock.setFixedTime(new Date("2026-07-19T17:00:00Z"));
    await signIn(page);
    await expect(monday(page)).toContainText("IB-502");
  }, testInfo, options);

  let observedTag: string | undefined;
  let feedStatus = 304;
  backendHandler.respond = withFakeTigerDuckLogin((request, response) => {
    if (request.url !== path) return response.writeHead(404).end();
    observedTag = request.headers["if-none-match"];
    if (feedStatus === 503) return request.destroy();
    if (feedStatus === 304 && observedTag === etag) return response.writeHead(304).end();
    return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
      term: "1241",
      changes: [{ id: 2, course_no: courseNo, kind: "room", room: "IB-777", class_days: ["2026-07-20"] }],
    }));
  });

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await page.clock.setFixedTime(new Date("2026-07-19T17:00:00Z"));
    await signIn(page);
    await expect.poll(() => observedTag).toBe(etag);
    await expect(monday(page)).toContainText("IB-502");

    const refresh = page.getByRole("button", { name: "Refresh", exact: true });
    feedStatus = 503;
    observedTag = undefined;
    await refresh.click();
    await expect.poll(() => observedTag).toBe(etag);
    await expect(monday(page)).toContainText("IB-502");

    feedStatus = 200;
    await refresh.click();
    await expect(monday(page)).toContainText("IB-301");
    await expect(monday(page)).not.toContainText(/IB-502|IB-777/);
  }, testInfo, options);
});

test("a conflicting course block keeps its weekly rooms and still marks an assessment", async ({
  page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering", { overlap: true });
  backendHandler.respond = withFakeTigerDuckLogin((request, response) => {
    if (request.url !== "/v4/calendar/course-changes") return response.writeHead(404).end();
    const meeting = { course_no: courseNo, class_days: ["2026-07-20"], periods: ["1"] };
    return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
      term: semester,
      changes: [
        { ...meeting, id: 1, kind: "room", room: "IB-502" },
        { ...meeting, id: 2, kind: "assessment", note_zh: "小考" },
      ],
    }));
  });
  await page.clock.setFixedTime(new Date("2026-07-19T17:00:00Z"));
  await signIn(page);

  const table = page.getByRole("table", { name: "Class table" });
  const firstPeriod = table.getByRole("row").filter({ hasText: "08:10" }).getByRole("cell").first();
  const overlap = table.getByRole("row").filter({ hasText: "09:10" }).getByRole("cell").first();
  await expect(firstPeriod).toContainText("Assessment");
  await expect(firstPeriod).toContainText("IB-301");
  await expect(overlap).toContainText("Assessment");
  await expect(overlap).toContainText("Networks");
  await expect(table.getByText("IB-502")).toHaveCount(0);
});

test("a course display name applies to every meeting and can be restored to its school name", async ({
  page, schoolHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  await signIn(page);

  const table = page.getByRole("table", { name: "Class table" });
  await table.getByRole("button", { name: /^Software Engineering/ }).first().click();
  const editor = page.getByRole("dialog", { name: "Rename" });
  await expect(editor.getByText("Default: Software Engineering")).toBeVisible();
  await editor.getByLabel("Course name").fill("Software Lab");
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editor).toBeHidden();
  await expect(table.getByRole("button", { name: /^Software Lab/ })).toHaveCount(4);

  await table.getByRole("button", { name: /^Software Lab/ }).first().click();
  await expect(editor.getByText("Default: Software Engineering")).toBeVisible();
  await editor.getByRole("button", { name: "Revert to default" }).click();
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(table.getByRole("button", { name: /^Software Engineering/ })).toHaveCount(4);
});

test("a course color applies to every meeting and restoring it keeps the display name", async ({
  page, schoolHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  await signIn(page);

  const table = page.getByRole("table", { name: "Class table" });
  const course = table.getByRole("button", { name: /^Software Engineering/ });
  const defaultColor = await course.first().evaluate((tile) => getComputedStyle(tile).borderInlineStartColor);
  await course.first().click();
  const editor = page.getByRole("dialog", { name: "Rename" });
  await editor.getByLabel("Course name").fill("Software Lab");
  await editor.getByLabel("Custom color").fill("#da5514");
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editor).toBeHidden();

  const renamed = table.getByRole("button", { name: /^Software Lab/ });
  await expect(renamed).toHaveCount(4);
  for (const tile of await renamed.all()) {
    await expect(tile).toHaveCSS("border-inline-start-color", "rgb(218, 85, 20)");
  }
  await renamed.first().click();
  await editor.getByRole("button", { name: "Reset" }).click();
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editor).toBeHidden();
  await expect(renamed.first()).toHaveCSS("border-inline-start-color", defaultColor);
});

test("course customizations survive an offline relaunch and are cleared on sign-out", async ({
  backendOrigin, schoolOrigin, schoolHandler,
}, testInfo) => {
  const options = {
    systemLanguages: ["en-US"],
    testEndpoints: { backend: backendOrigin, school: schoolOrigin },
    testKeystore: "available" as const,
  };
  const live = fakeTimetable("Software Engineering");
  schoolHandler.respond = live;

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await signIn(page);
    const table = page.getByRole("table", { name: "Class table" });
    await table.getByRole("button", { name: /^Software Engineering/ }).first().click();
    const editor = page.getByRole("dialog", { name: "Rename" });
    await editor.getByLabel("Course name").fill("Software Lab");
    await editor.getByLabel("Custom color").fill("#da5514");
    await editor.getByRole("button", { name: "Save", exact: true }).click();
    await expect(table.getByRole("button", { name: /^Software Lab/ }).first())
      .toHaveCSS("border-inline-start-color", "rgb(218, 85, 20)");
  }, testInfo, options);

  schoolHandler.respond = (request) => request.destroy();
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(page.getByText(offlineMessage, { exact: true })).toBeVisible();
    const table = page.getByRole("table", { name: "Class table" });
    await expect(table.getByRole("button", { name: /^Software Lab/ }).first())
      .toHaveCSS("border-inline-start-color", "rgb(218, 85, 20)");

    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Sign in to school system" })).toBeVisible();
    await expect(stat(desktopProfilePath(testInfo, "school-credentials.json")))
      .rejects.toMatchObject({ code: "ENOENT" });
    schoolHandler.respond = live;
    await signIn(page);
    const course = table.getByRole("button", { name: /^Software Engineering/ }).first();
    await expect(course).toBeEnabled();
    await expect(course).not.toHaveCSS("border-inline-start-color", "rgb(218, 85, 20)");
    await course.click();
    const editor = page.getByRole("dialog", { name: "Rename" });
    await expect(editor.getByRole("button", { name: "Reset" })).toBeDisabled();
    await expect(editor.getByRole("button", { name: "Revert to default" })).toBeDisabled();
  }, testInfo, options);
});

test("TigerSync uploads school meetings and reconciles independent course edits", async ({
  page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  const courseKey = "client:1232:CS1234567";
  const payloads: unknown[] = [];
  let revision = 1;
  let name = "Phone Name";
  let color = "#3164b8";
  const pages: Array<string | null> = [];
  let extraCourse = false;
  backendHandler.respond = withFakeTigerDuckLogin(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const json = (value: unknown) => response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(value));
    if (request.headers.authorization !== "Bearer fixture-access-token") return response.writeHead(401).end();
    if (url.pathname.endsWith("/preferences")) return json({});
    if (url.pathname === "/v4/sync/revision") return json({ revision });
    if (url.pathname === "/v4/sync/full") return json({
      current_revision: revision,
      courses: extraCourse ? [{
        course_key: "client:1232:CS7654321", course_name: "Phone Elective",
        source: "user_added", schedule_json: { "2": ["3"] }, classroom_map: { "2-3": "TR-500" },
      }] : [],
      course_overrides: [{ course_key: courseKey, custom_names: { en: name }, color_hex: color }],
      assignments: [],
      assignment_overrides: [],
    });
    if (url.pathname === "/v4/sync") {
      const since = url.searchParams.get("since_revision");
      pages.push(since);
      if (since === "1" && revision === 3) return json({
        current_revision: 3, returned_until_revision: 2, has_more: true,
        changes: [{ revision: 2, entity_type: "assignment", entity_id: "assignment-1", operation: "upsert", payload: {} }],
      });
      return json({
        current_revision: revision, returned_until_revision: revision, has_more: false,
        changes: [{ revision, entity_type: "course_override", entity_id: "course-1", operation: "upsert", payload: { fields: ["custom_name"] } }],
      });
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    if (url.pathname === "/v4/sync/courses/upload") {
      payloads.push(JSON.parse(Buffer.concat(chunks).toString()));
      return json({ accepted_keys: [courseKey] });
    }
    if (decodeURIComponent(url.pathname) === "/v4/sync/courses/" + courseKey + "/override") {
      const body = JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown>;
      payloads.push(body);
      if (typeof body.custom_name === "string") name = body.custom_name;
      // The server already has a newer color edit from a second device.
      return json({ custom_names: { en: name }, color_hex: color, applied: body.custom_name ? ["custom_name"] : [] });
    }
    response.writeHead(404).end();
  });

  await signIn(page);
  const table = page.getByRole("table", { name: "Class table" });
  await expect(table.getByRole("button", { name: /^Phone Name/ }).first())
    .toHaveCSS("border-inline-start-color", "rgb(49, 100, 184)");
  await expect.poll(() => payloads).toContainEqual(expect.objectContaining({
    roster_terms: ["1232"],
    courses: [expect.objectContaining({
      semester: "1232", course_no: "CS1234567", course_name: "Software Engineering",
      schedule_json: { "1": ["1", "2"], "6": ["2"], "7": ["2"] },
      classroom_map: { "1-1": "IB-301", "1-2": "IB-301", "6-2": "TR-202", "7-2": "TR-202" },
    })],
  }));

  await table.getByRole("button", { name: /^Phone Name/ }).first().click();
  const editor = page.getByRole("dialog", { name: "Rename" });
  await editor.getByLabel("Course name").fill("Desktop Name");
  await editor.getByLabel("Custom color").fill("#da5514");
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => payloads).toContainEqual({ custom_name: "Desktop Name", locale: "en", age_ms: expect.any(Number) });
  await expect.poll(() => payloads).toContainEqual({ color_hex: "#da5514", age_ms: expect.any(Number) });
  await expect(table.getByRole("button", { name: /^Desktop Name/ }).first())
    .toHaveCSS("border-inline-start-color", "rgb(49, 100, 184)");

  revision = 3;
  name = "Phone Follow-up";
  color = "#26a269";
  extraCourse = true;
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(table.getByRole("button", { name: /^Phone Follow-up/ }).first())
    .toHaveCSS("border-inline-start-color", "rgb(38, 162, 105)");
  await expect(table.getByRole("button", { name: /^Phone Elective/ })).toContainText("TR-500");
  expect([...new Set(pages)]).toEqual(["1", "2"]);
});

test("TigerSync stops both directions while off and checks conflicts after a stale revision", async ({
  page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  const courseKey = "client:1232:CS1234567";
  let revision = 1;
  let phoneName = "Shared Name";
  const syncRequests: string[] = [];
  const preferences: unknown[] = [];
  backendHandler.respond = withFakeTigerDuckLogin(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const reply = (status: number, value: unknown) =>
      response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
    if (url.pathname.endsWith("/preferences")) {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      preferences.push(JSON.parse(Buffer.concat(chunks).toString()));
      return reply(200, {});
    }
    if (!url.pathname.startsWith("/v4/sync")) return reply(404, {});
    syncRequests.push(`${request.method} ${url.pathname}${url.search}`);
    if (url.pathname === "/v4/sync/revision") return reply(200, { revision });
    if (url.pathname === "/v4/sync/courses/upload") return reply(200, { accepted_keys: [courseKey] });
    if (url.pathname === "/v4/sync") return reply(409, { error: "sync_revision_expired" });
    if (url.pathname === "/v4/sync/full") return reply(200, {
      current_revision: revision,
      courses: [{ course_key: courseKey, course_name: "Software Engineering", enrollment_status: "enrolled" }],
      course_overrides: [{ course_key: courseKey, custom_names: { en: phoneName } }],
      assignments: [],
      assignment_overrides: [],
    });
    return reply(404, {});
  });

  await signIn(page);
  const table = page.getByRole("table", { name: "Class table" });
  await expect(table.getByRole("button", { name: /^Shared Name/ }).first()).toBeVisible();
  await expect.poll(() => syncRequests).toContain("POST /v4/sync/courses/upload");
  const settings = page.getByRole("button", { name: "Settings", exact: true });
  await settings.click();
  const master = page.getByRole("switch", { name: "Sync course information" });
  await expect(master).toBeChecked();
  const allCourses = page.getByRole("switch", { name: "All courses" });
  const names = page.getByRole("switch", { name: "Custom course names" });
  const colors = page.getByRole("switch", { name: "Course colours" });
  await expect(allCourses).toBeChecked();
  await expect(names).toBeChecked();
  await expect(colors).toBeChecked();
  await expect(page.getByRole("switch", { name: "Assignments", exact: true })).toBeChecked();
  await master.click();
  await expect.poll(() => preferences.at(-1)).toMatchObject({ cloud_sync_enabled: false });
  const before = syncRequests.length;

  revision = 30;
  phoneName = "New Phone Name";
  await page.getByRole("button", { name: "Class table", exact: true }).click();
  await expect(page.getByRole("button", { name: "Refresh", exact: true })).toBeEnabled();
  await table.getByRole("button", { name: /^Shared Name/ }).first().click();
  const editor = page.getByRole("dialog", { name: "Rename" });
  await editor.getByLabel("Course name").fill("Local While Off");
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(table.getByRole("button", { name: /^Local While Off/ }).first()).toBeVisible();
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.getByRole("button", { name: "Refresh", exact: true })).toBeEnabled();
  await settings.click();
  await expect(master).not.toBeChecked();
  expect(syncRequests).toHaveLength(before);

  await master.click();
  await expect.poll(() => syncRequests).toContain("GET /v4/sync?since_revision=1&limit=100");
  await expect.poll(() => syncRequests.slice(before)).toContain("GET /v4/sync/full");
  await expect(page.getByRole("heading", { name: "Sync Conflict" })).toBeVisible();
  expect(syncRequests.some((path) => path.startsWith("PATCH /v4/sync"))).toBe(false);
  await page.getByRole("button", { name: "Use Server", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Sync Conflict" })).toBeHidden();
  await page.getByRole("button", { name: "Class table", exact: true }).click();
  await expect(table.getByRole("button", { name: /^New Phone Name/ }).first()).toBeVisible();
});

test("Use Local resets the term and reuploads school courses without creating hides", async ({
  page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  let remoteOnly = false;
  const mutations: string[] = [];
  const uploads: unknown[] = [];
  backendHandler.respond = withFakeTigerDuckLogin(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const reply = (value: unknown) => response.writeHead(200, { "content-type": "application/json" })
      .end(JSON.stringify(value));
    if (url.pathname.endsWith("/preferences")) return reply({});
    if (url.pathname === "/v4/sync/revision") return reply({ revision: remoteOnly ? 2 : 1 });
    if (url.pathname === "/v4/sync") {
      return reply({ returned_until_revision: 2, has_more: false, changes: [
        { entity_type: "course", operation: "upsert", payload: {} },
      ] });
    }
    if (url.pathname === "/v4/sync/full") return reply({
      current_revision: remoteOnly ? 2 : 1,
      courses: [
        { course_key: "client:1232:CS1234567", course_name: "Software Engineering" },
        ...remoteOnly ? [{ course_key: "client:1232:CS7654321", course_name: "Phone Elective" }] : [],
      ],
      course_overrides: [], assignments: [], assignment_overrides: [],
    });
    if (request.method === "DELETE") {
      mutations.push(`${url.pathname}${url.search}`);
      return reply({ applied: true, reset_hlc: 123 });
    }
    if (url.pathname === "/v4/sync/courses/upload") {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      uploads.push(JSON.parse(Buffer.concat(chunks).toString()));
      return reply({});
    }
    return response.writeHead(404).end();
  });
  await signIn(page);
  await expect.poll(() => uploads.length).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const master = page.getByRole("switch", { name: "Sync course information" });
  await master.click();
  await expect(master).not.toBeChecked();
  remoteOnly = true;
  const uploadsBefore = uploads.length;
  await master.click();
  await page.getByRole("button", { name: "Use Local", exact: true }).click();
  await expect.poll(() => uploads.length).toBeGreaterThan(uploadsBefore);
  expect(mutations).toEqual(["/v4/sync/courses?semester=1232&age_ms=0"]);
  expect(uploads.at(-1)).toMatchObject({
    roster_terms: ["1232"], courses: [{ course_no: "CS1234567" }],
  });
});
