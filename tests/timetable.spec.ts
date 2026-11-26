import type { Page } from "@playwright/test";
import type { RequestListener } from "node:http";
import { withDesktop } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";
import { fakePassword, fakeSchoolLogin, fakeStudentId } from "./fixtures/school-login";

test.use({ systemLanguages: ["en-US"] });

const courseNo = "CS1234567";
const semester = "1232";

function fakeTimetable(courseName: string, options: { term?: string; closed?: boolean } = {}): RequestListener {
  const term = options.term ?? semester;
  const login = fakeSchoolLogin();
  return async (request, response) => {
    const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    if (path === "/course-callback") {
      response.setHeader("Set-Cookie", "selection=yes; Path=/; Secure; HttpOnly");
    }
    if (path === "/ChooseList/D01/D01" && request.headers.cookie === "selection=yes") {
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
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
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

test("the saved timetable stays visible during an offline refresh and can be refreshed after reconnecting", async ({
  page, schoolHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  await signIn(page);
  const table = page.getByRole("table", { name: "Class table" });
  await expect(table.getByText("Software Engineering").first()).toBeVisible();
  const lastUpdated = page.getByText("Last updated", { exact: true }).locator("..").locator("time");
  await expect(lastUpdated).toHaveAttribute("datetime", /\d{4}-\d{2}-\d{2}T/);
  const timestamp = await lastUpdated.getAttribute("datetime");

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
    await expect(lastUpdated).toHaveAttribute("datetime", timestamp!);
  } finally {
    failRosterRequest?.();
  }
  await expect(page.getByRole("alert")).toHaveText("Unable to connect. Please check your network connection.");
  await expect(table.getByText("Software Engineering").first()).toBeVisible();
  await expect(lastUpdated).toHaveAttribute("datetime", timestamp!);

  schoolHandler.respond = fakeTimetable("Distributed Systems", { closed: true });
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(table.getByText("Distributed Systems").first()).toBeVisible();
  await expect(lastUpdated).not.toHaveAttribute("datetime", timestamp!);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("without an open or remembered selection term, the latest started academic term supplies the roster term", async ({
  page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Distributed Systems", { term: "113H", closed: true });
  backendHandler.respond = (request, response) => {
    if (request.url !== "/v4/calendar/semesters") return response.writeHead(404).end();
    return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
      semesters: [
        { code: "1751", start: "2086-09-01", end: "2087-01-18" },
        { code: "113H", start: "2025-07-01", end: "2025-08-19" },
        { code: "1132", start: "2025-02-17", end: "2025-06-20" },
      ],
      holidays: [],
    }));
  };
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
    await signIn(page);
    await expect(page.getByText("Unable to connect. Please check your network connection.", { exact: true })).toBeVisible();
    await expect(getCourse(page)).toBeVisible();
  }, testInfo, options);
});
