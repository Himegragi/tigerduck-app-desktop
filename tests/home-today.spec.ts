import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/network";
import { withFakeTigerDuckLogin } from "./fixtures/school-login";
import { signInToSchool } from "./fixtures/sign-in";
import { fakeTimetable, timetableCourseNo, timetableSemester } from "./fixtures/timetable";

test.use({ systemLanguages: ["en-US"] });

// 2026-03-02 is a Monday. The fixture course meets on Monday periods 1-2 (08:10-10:00).
const monday = "2026-03-02";
const linearAlgebra = { courseNo: "MA1100001", courseName: "Linear Algebra", node: "M3", room: "TR-313" };

test.beforeEach(({ backendHandler }) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
});

async function signIn(page: Page) {
  await expect(await signInToSchool(page)).toHaveCount(0);
}

function todayCard(page: Page) {
  return page.getByRole("region", { name: "Today", exact: true });
}

async function reopenHomeAt(page: Page, time: string) {
  await page.clock.setFixedTime(time);
  await page.getByRole("navigation").getByRole("button", { name: "Announcements", exact: true }).click();
  await page.getByRole("navigation").getByRole("button", { name: "Home", exact: true }).click();
}

test("today's classes show their start times, mark the running class and fade the finished ones", async ({
  page, schoolHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering", { extraCourses: [linearAlgebra] });
  await page.clock.setFixedTime(`${monday}T07:00:00+08:00`);
  await signIn(page);

  await expect(page.getByRole("heading", { name: "Today's courses", exact: true })).toBeVisible();
  const rows = todayCard(page).getByRole("listitem");
  await expect(rows).toHaveText([/^08:10\s*Software Engineering$/, /^10:20\s*Linear Algebra$/]);
  const [software, algebra] = [rows.nth(0), rows.nth(1)];
  await expect(software).toHaveCSS("opacity", "1");
  await expect(algebra).toHaveCSS("opacity", "1");

  await reopenHomeAt(page, `${monday}T08:30:00+08:00`);
  await expect(software).toHaveText(/^08:10\s*Software Engineering\s*NOW$/);
  await expect(algebra).not.toContainText("NOW");

  await reopenHomeAt(page, `${monday}T10:30:00+08:00`);
  await expect(software).toHaveCSS("opacity", "0.45");
  await expect(software).not.toContainText("NOW");
  await expect(algebra).toContainText("NOW");
  await expect(algebra).toHaveCSS("opacity", "1");

  await reopenHomeAt(page, `${monday}T12:00:00+08:00`);
  await expect(software).toHaveCSS("opacity", "0.45");
  await expect(algebra).toHaveCSS("opacity", "0.45");
  await expect(todayCard(page).getByText("NOW", { exact: true })).toHaveCount(0);
});

test("today's classes use the student's course display name and colour", async ({ page, schoolHandler }) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  await page.clock.setFixedTime(`${monday}T08:30:00+08:00`);
  await signIn(page);
  await expect(todayCard(page).getByRole("listitem")).toHaveText([/Software Engineering/]);

  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("table", { name: "Class table" }).getByRole("button", { name: /^Software Engineering/ })
    .first().click();
  const editor = page.getByRole("dialog", { name: "Rename" });
  await editor.getByLabel("Course name").fill("Software Lab");
  await editor.getByLabel("Custom color").fill("#da5514");
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editor).toBeHidden();
  await page.getByRole("navigation").getByRole("button", { name: "Home", exact: true }).click();

  const row = todayCard(page).getByRole("listitem");
  await expect(row).toHaveText(/^08:10\s*Software Lab\s*NOW$/);
  await expect(row).toHaveCSS("background-color", "rgb(218, 85, 20)");
});

test("the Today card lists at most six classes and counts the rest", async ({ page, schoolHandler }) => {
  const extraCourses = ["3", "4", "5", "6", "7", "8"].map((period) => ({
    courseNo: `GE110000${period}`, courseName: `Elective ${period}`, node: `M${period}`, room: `TR-30${period}`,
  }));
  schoolHandler.respond = fakeTimetable("Software Engineering", { extraCourses });
  await page.clock.setFixedTime(`${monday}T07:00:00+08:00`);
  await signIn(page);

  const card = todayCard(page);
  await expect(card.getByRole("listitem")).toHaveText([
    /^08:10\s*Software Engineering$/, /^10:20\s*Elective 3$/, /^11:20\s*Elective 4$/,
    /^12:20\s*Elective 5$/, /^13:20\s*Elective 6$/, /^14:20\s*Elective 7$/,
  ]);
  await expect(card.getByText("+1 more", { exact: true })).toBeVisible();
});

test("the Today card applies today's cancellations, room changes and time changes", async ({
  page, schoolHandler, backendHandler,
}) => {
  const elective = { courseNo: "GE1100006", courseName: "Elective 6", node: "M6, M7", room: "TR-306" };
  schoolHandler.respond = fakeTimetable("Software Engineering", { extraCourses: [linearAlgebra, elective] });
  backendHandler.respond = withFakeTigerDuckLogin((request, response) => {
    if (request.url !== "/v4/calendar/course-changes") return response.writeHead(404).end();
    const today = { class_days: [monday] };
    return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
      term: timetableSemester,
      changes: [
        { ...today, id: 1, course_no: timetableCourseNo, kind: "room", room: "IB-502", periods: null },
        { ...today, id: 2, course_no: timetableCourseNo, kind: "start", start: "08:30", periods: null },
        { ...today, id: 3, course_no: linearAlgebra.courseNo, kind: "cancelled", periods: null },
        { ...today, id: 4, course_no: elective.courseNo, kind: "cancelled", periods: ["6"] },
        { id: 5, course_no: timetableCourseNo, kind: "cancelled", periods: null, class_days: ["2026-03-09"] },
      ],
    }));
  });
  await page.clock.setFixedTime(`${monday}T08:20:00+08:00`);
  await signIn(page);

  const rows = todayCard(page).getByRole("listitem");
  await expect(rows).toHaveText([/^08:30\s*Software Engineering\s*IB-502$/, /^14:20\s*Elective 6$/]);

  await reopenHomeAt(page, `${monday}T08:30:00+08:00`);
  await expect(rows.first()).toHaveText(/^08:30\s*Software Engineering\s*IB-502\s*NOW$/);
});

test.describe("Traditional Chinese", () => {
  test.use({ systemLanguages: ["zh-TW"] });

  test("the Today card uses the Apple app's Traditional Chinese wording", async ({ page, schoolHandler }) => {
    const extraCourses = ["3", "4", "5", "6", "7", "8", "9"].map((period) => ({
      courseNo: `GE110000${period}`, courseName: `Elective ${period}`, node: `M${period}`, room: `TR-30${period}`,
    }));
    schoolHandler.respond = fakeTimetable("Software Engineering", { extraCourses, language: "zh" });
    await page.clock.setFixedTime(`${monday}T08:30:00+08:00`);
    await signInToSchool(page);

    await expect(page.getByRole("heading", { name: "今日課程", exact: true })).toBeVisible();
    const card = page.getByRole("region", { name: "今天", exact: true });
    await expect(card.getByRole("listitem").first()).toContainText("進行中");
    await expect(card.getByText("還有 2 個", { exact: true })).toBeVisible();
  });
});
