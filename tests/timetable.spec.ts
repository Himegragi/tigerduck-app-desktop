import type { Page } from "@playwright/test";
import { stat } from "node:fs/promises";
import type { RequestListener } from "node:http";
import { withDesktop } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";
import { fakePassword, fakeSchoolLogin, fakeStudentId, withFakeTigerDuckLogin } from "./fixtures/school-login";

test.use({ systemLanguages: ["en-US"] });

const courseNo = "CS1234567";
const semester = "1232";
const offlineMessage = "Unable to connect. Please check your network connection.";

test.beforeEach(({ backendHandler }) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
});

function fakeTimetable(
  courseName: string,
  options: { term?: string; closed?: boolean; selectionCookie?: string } = {},
): RequestListener {
  const term = options.term ?? semester;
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
        <tr><td>${courseNo}</td><td>Selected</td></tr></table>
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
    await expect(stat(testInfo.outputPath("user-data", "school-credentials.json")))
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

test("a course display name applies to every meeting and can be restored to its school name", async ({
  page, schoolHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  await signIn(page);

  const table = page.getByRole("table", { name: "Class table" });
  await table.getByRole("button", { name: /^Software Engineering/ }).first().click();
  const editor = page.getByRole("dialog", { name: "Customize course" });
  await expect(editor.getByText("Original course name: Software Engineering")).toBeVisible();
  await editor.getByLabel("Course display name").fill("Software Lab");
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editor).toBeHidden();
  await expect(table.getByRole("button", { name: /^Software Lab/ })).toHaveCount(4);

  await table.getByRole("button", { name: /^Software Lab/ }).first().click();
  await expect(editor.getByText("Original course name: Software Engineering")).toBeVisible();
  await editor.getByRole("button", { name: "Restore original name" }).click();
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
  const editor = page.getByRole("dialog", { name: "Customize course" });
  await editor.getByLabel("Course display name").fill("Software Lab");
  await editor.getByLabel("Custom color").fill("#da5514");
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editor).toBeHidden();

  const renamed = table.getByRole("button", { name: /^Software Lab/ });
  await expect(renamed).toHaveCount(4);
  for (const tile of await renamed.all()) {
    await expect(tile).toHaveCSS("border-inline-start-color", "rgb(218, 85, 20)");
  }
  await renamed.first().click();
  await editor.getByRole("button", { name: "Restore default color" }).click();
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
    const editor = page.getByRole("dialog", { name: "Customize course" });
    await editor.getByLabel("Course display name").fill("Software Lab");
    await editor.getByLabel("Custom color").fill("#da5514");
    await editor.getByRole("button", { name: "Save", exact: true }).click();
    await expect(table.getByRole("button", { name: /^Software Lab/ }).first())
      .toHaveCSS("border-inline-start-color", "rgb(218, 85, 20)");
  }, testInfo, options);

  schoolHandler.respond = (request, response) => {
    if (request.url === "/ChooseList/D01/D01") return request.destroy();
    return live(request, response);
  };
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(page.getByText(offlineMessage, { exact: true })).toBeVisible();
    const table = page.getByRole("table", { name: "Class table" });
    await expect(table.getByRole("button", { name: /^Software Lab/ }).first())
      .toHaveCSS("border-inline-start-color", "rgb(218, 85, 20)");

    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Sign in to school system" })).toBeVisible();
    await expect(stat(testInfo.outputPath("user-data", "school-credentials.json")))
      .rejects.toMatchObject({ code: "ENOENT" });
    schoolHandler.respond = live;
    await signIn(page);
    const course = table.getByRole("button", { name: /^Software Engineering/ }).first();
    await expect(course).toBeEnabled();
    await expect(course).not.toHaveCSS("border-inline-start-color", "rgb(218, 85, 20)");
    await course.click();
    const editor = page.getByRole("dialog", { name: "Customize course" });
    await expect(editor.getByRole("button", { name: "Restore default color" })).toBeDisabled();
    await expect(editor.getByRole("button", { name: "Restore original name" })).toBeDisabled();
  }, testInfo, options);
});
