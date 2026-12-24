import type { Page } from "@playwright/test";
import type { RequestListener } from "node:http";
import { expect, test } from "./fixtures/network";
import { withSchoolCalendar } from "./fixtures/school-calendar";
import { withFakeTigerDuckLogin } from "./fixtures/school-login";
import { signInToSchool } from "./fixtures/sign-in";
import { withTeachingTerm } from "./fixtures/course-changes";
import { fakeTimetable, timetableCourseNo, timetableSemester } from "./fixtures/timetable";

test.use({ systemLanguages: ["en-US"] });

// 2026-03-02 is a Monday. The fixture course meets on Monday periods 1-2 (08:10-10:00) in IB-301
// and on Saturday and Sunday period 2 (09:10-10:00) in TR-202.
const monday = "2026-03-02";
const linearAlgebra = { courseNo: "MA1100001", courseName: "Linear Algebra", node: "M3", room: "TR-313" };

test.beforeEach(({ backendHandler }) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
});

async function signIn(page: Page) {
  // Longer than the default, as in `tigerduck-revoked.spec.ts`: a launch's first sign-in goes through the
  // school, Moodle and the backend before the screen closes, and ran past 5 s under load.
  await expect(await signInToSchool(page)).toHaveCount(0, { timeout: 15_000 });
}

function nextClassCard(page: Page, name = "Next class") {
  return page.getByRole("region", { name, exact: true });
}

async function reopenHomeAt(page: Page, time: string, { away = "Announcements", home = "Home" } = {}) {
  await page.clock.setFixedTime(time);
  await page.getByRole("navigation").getByRole("button", { name: away, exact: true }).click();
  await page.getByRole("navigation").getByRole("button", { name: home, exact: true }).click();
}

/** A backend whose term runs from 2026-02-16 to 2026-06-30 with a day off on each of `holidays`. */
function termWithHolidays(holidays: string[]): RequestListener {
  return withFakeTigerDuckLogin((request, response) => {
    if (request.url === "/links/ntust-calendar") {
      return response.writeHead(307, { location: "https://www.academic.ntust.edu.tw/p/404-1048-78935.php" }).end();
    }
    if (request.url !== "/v4/calendar/semesters") return response.writeHead(404).end();
    return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
      revision: 1,
      semesters: [{ code: timetableSemester, start: "2026-02-16", end: "2026-06-30" }],
      holidays: holidays.map((day, index) => ({ id: index + 1, name_zh: "補假", name_en: "Day off", start: day, end: day })),
    }));
  });
}

test("the Next class card counts down to the next class, then to the end of the running one", async ({
  page, schoolHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering", { extraCourses: [linearAlgebra] });
  await page.clock.setFixedTime(`${monday}T07:00:00+08:00`);
  await signIn(page);

  const card = nextClassCard(page);
  await expect(card.getByText("08:10–10:00", { exact: true })).toBeVisible();
  await expect(card.getByText("Software Eng", { exact: true })).toBeVisible();
  await expect(card.getByText("IB-301", { exact: true })).toBeVisible();
  await expect(card.getByText("Starts in 1h 10m", { exact: true })).toBeVisible();
  await expect(card.getByText("IN CLASS", { exact: true })).toHaveCount(0);

  await reopenHomeAt(page, `${monday}T08:30:00+08:00`);
  await expect(card.getByText("08:10–10:00", { exact: true })).toBeVisible();
  await expect(card.getByText("IN CLASS", { exact: true })).toBeVisible();
  await expect(card.getByText("Ends in 1h 30m", { exact: true })).toBeVisible();

  await reopenHomeAt(page, `${monday}T10:05:00+08:00`);
  await expect(card.getByText("10:20–11:10", { exact: true })).toBeVisible();
  await expect(card.getByText("Linear Algebra", { exact: true })).toBeVisible();
  await expect(card.getByText("TR-313", { exact: true })).toBeVisible();
  await expect(card.getByText("Starts in 15m", { exact: true })).toBeVisible();

  await reopenHomeAt(page, `${monday}T11:09:30+08:00`);
  await expect(card.getByText("IN CLASS", { exact: true })).toBeVisible();
  await expect(card.getByText("Ends in 0m", { exact: true })).toBeVisible();
});

test("the Next class card looks up to seven days ahead and skips holidays", async ({
  page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = withSchoolCalendar(fakeTimetable("Software Engineering"));
  backendHandler.respond = termWithHolidays(["2026-03-09", "2026-03-14", "2026-03-15"]);
  // Sunday after its class: the next three class days are holidays, and Monday 2026-03-16 is eight days ahead.
  await page.clock.setFixedTime("2026-03-08T12:00:00+08:00");
  await signIn(page);

  const card = nextClassCard(page);
  await expect(card.getByText("No more classes today", { exact: true })).toBeVisible();
  await expect(card.getByText(/^Starts in/)).toHaveCount(0);

  // On the Monday holiday, Monday 2026-03-16 is seven days ahead.
  await reopenHomeAt(page, "2026-03-09T07:00:00+08:00");
  await expect(card.getByText("08:10–10:00", { exact: true })).toBeVisible();
  await expect(card.getByText("Software Eng", { exact: true })).toBeVisible();
  await expect(card.getByText("Starts in 169h 10m", { exact: true })).toBeVisible();
  await expect(card.getByText("No more classes today", { exact: true })).toHaveCount(0);

  // A Tuesday without classes: the Saturday class comes next.
  await reopenHomeAt(page, "2026-03-03T07:00:00+08:00");
  await expect(card.getByText("09:10–10:00", { exact: true })).toBeVisible();
  await expect(card.getByText("TR-202", { exact: true })).toBeVisible();
  await expect(card.getByText("Starts in 98h 10m", { exact: true })).toBeVisible();
});

test("the Next class card lists every class that starts at the same time and follows the later running class", async ({ page, schoolHandler }) => {
  const statistics = { courseNo: "MA1100002", courseName: "Statistics", node: "M1, M2, M3", room: "TR-412" };
  schoolHandler.respond = fakeTimetable("Software Engineering", { extraCourses: [statistics, linearAlgebra] });
  await page.clock.setFixedTime(`${monday}T07:00:00+08:00`);
  await signIn(page);

  const card = nextClassCard(page);
  await expect(card.getByRole("listitem")).toHaveText(["Software Eng", "Stats"]);
  await expect(card.getByText("Starts in 1h 10m", { exact: true })).toBeVisible();
  await expect(card.getByText("08:10–10:00", { exact: true })).toBeVisible();
  await expect(card.getByText("Linear Algebra", { exact: true })).toHaveCount(0);
  await expect(card.getByText(/IB-301|TR-412/)).toHaveCount(0);

  // Statistics ends at 11:10, after Software Engineering: the countdown runs to the later end.
  await reopenHomeAt(page, `${monday}T08:30:00+08:00`);
  await expect(card.getByRole("listitem")).toHaveText(["Software Eng", "Stats"]);
  await expect(card.getByText("IN CLASS", { exact: true })).toBeVisible();
  await expect(card.getByText("Ends in 2h 40m", { exact: true })).toBeVisible();

  // Both run at 10:30: the card follows the class that started later.
  await reopenHomeAt(page, `${monday}T10:30:00+08:00`);
  await expect(card.getByText("10:20–11:10", { exact: true })).toBeVisible();
  await expect(card.getByText("Linear Algebra", { exact: true })).toBeVisible();
  await expect(card.getByText("Stats", { exact: true })).toHaveCount(0);
  await expect(card.getByText("Ends in 40m", { exact: true })).toBeVisible();
});

test("the Next class card marks a changed room and shows the same room as the Today card", async ({
  page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering", { extraCourses: [linearAlgebra] });
  backendHandler.respond = withTeachingTerm(timetableSemester, (request, response) => {
    if (request.url !== "/v4/calendar/course-changes") return response.writeHead(404).end();
    const today = { class_days: [monday] };
    return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
      term: timetableSemester, version: "fixture", unchanged: false,
      changes: [
        { ...today, id: 1, course_no: timetableCourseNo, kind: "room", room: "IB-502", periods: null },
        { ...today, id: 2, course_no: linearAlgebra.courseNo, kind: "online", periods: null },
      ],
    }));
  });
  await page.clock.setFixedTime(`${monday}T07:00:00+08:00`);
  await signIn(page);

  const card = nextClassCard(page);
  const todayRows = page.getByRole("region", { name: "Today", exact: true }).getByRole("listitem");
  const changedRoom = card.getByText("IB-502", { exact: true });
  await expect(changedRoom).toBeVisible();
  await expect(changedRoom).toHaveCSS("font-weight", "600");
  await expect(card.getByText("IB-301", { exact: true })).toHaveCount(0);
  await expect(todayRows.first()).toHaveText(/^08:10\s*Software Eng\s*IB-502$/);

  await reopenHomeAt(page, `${monday}T10:05:00+08:00`);
  await expect(card.getByText("Linear Algebra", { exact: true })).toBeVisible();
  await expect(card.getByText("Online", { exact: true })).toHaveCSS("font-weight", "600");
  await expect(card.getByText("TR-313", { exact: true })).toHaveCount(0);
  await expect(todayRows.nth(1)).toHaveText(/^10:20\s*Linear Algebra\s*Online$/);
});

test("the Next class card shows an unchanged room without marking it", async ({ page, schoolHandler }) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  await page.clock.setFixedTime(`${monday}T07:00:00+08:00`);
  await signIn(page);
  await expect(nextClassCard(page).getByText("IB-301", { exact: true })).toHaveCSS("font-weight", "400");
});

test.describe("Traditional Chinese", () => {
  test.use({ systemLanguages: ["zh-TW"] });
  const zhNavigation = { away: "公告", home: "首頁" };

  test("the Next class card uses the Apple app's Traditional Chinese wording", async ({
    page, schoolHandler, backendHandler,
  }) => {
    schoolHandler.respond = withSchoolCalendar(fakeTimetable("Software Engineering", { language: "zh" }));
    backendHandler.respond = termWithHolidays([]);
    await page.clock.setFixedTime(`${monday}T07:00:00+08:00`);
    await signInToSchool(page);

    const card = nextClassCard(page, "下一堂課");
    await expect(card.getByText("1h 10m 後開始", { exact: true })).toBeVisible();

    await reopenHomeAt(page, `${monday}T08:30:00+08:00`, zhNavigation);
    await expect(card.getByText("上課中", { exact: true })).toBeVisible();
    await expect(card.getByText("1h 30m 後結束", { exact: true })).toBeVisible();

    await reopenHomeAt(page, "2026-06-29T12:00:00+08:00", zhNavigation);
    await expect(card.getByText("今日課程已結束", { exact: true })).toBeVisible();
  });
});
