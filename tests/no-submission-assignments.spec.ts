import { withDesktop } from "./fixtures/electron";
import { assignmentFilter, assignmentRow, chooseAssignmentMenuEntry } from "./fixtures/home-assignments";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { signInToSchool } from "./fixtures/sign-in";
import { fakeTimetable } from "./fixtures/timetable";

test.use({ systemLanguages: ["en-US"] });

test("assignments without uploads stay incomplete until Moodle displays a grade", async ({
  desktopOptions, schoolHandler, backendHandler, schoolOrigin,
}, testInfo) => {
  const time = Date.parse("2026-07-01T10:00:00Z");
  const due = time / 1000 + 30;
  const roster = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
  const statuses = new Map<number, unknown>();
  const status = (gradefordisplay?: string) => ({
    lastattempt: { gradingstatus: "notgraded", submission: { status: "submitted", timemodified: due + 10 } },
    feedback: { gradefordisplay },
  });
  statuses.set(32, status("-"));
  statuses.set(33, status("<strong>85</strong> / 100"));
  statuses.set(34, { exception: "moodle_exception", errorcode: "sitemaintenance" });
  const moodle = fakeAssignmentSchool({
    assignmentStatus: statuses,
    extraNetworkAssignments: ["Attendance", "Participation", "Lab observation"].map((name, index) => ({
      id: 32 + index, cmid: 4032 + index, name, duedate: due, cutoffdate: due, nosubmissions: 1,
    })),
  });
  schoolHandler.respond = (request, response) =>
    request.url?.startsWith("/webservice/") ? moodle(request, response) : roster(request, response);
  backendHandler.respond = fakeTeachingTerm;
  const options = { ...desktopOptions, testKeystore: "available" as const };
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await page.clock.install({ time });
    await page.clock.pauseAt(time + 1000);
    await signInToSchool(page);
    const attendance = assignmentRow(page, "Attendance");
    await expect(attendance).toBeVisible();
    await expect(assignmentRow(page, "Lab observation")).toBeVisible();
    await expect(assignmentRow(page, "Participation")).toHaveCount(0);
    await page.clock.fastForward(60_000);
    await expect(attendance.getByText("Overdue", { exact: true })).toBeVisible();
    await expect(attendance).not.toContainText(/submitted/i);

    await desktop.evaluate(({ shell }) => {
      shell.openExternal = async url => { Reflect.set(shell, "testOpenedUrl", url); };
    });
    await attendance.click();
    await expect.poll(() => desktop.evaluate(({ shell }) => Reflect.get(shell, "testOpenedUrl")))
      .toBe(`${schoolOrigin}/mod/assign/view.php?id=4032`);
    await chooseAssignmentMenuEntry(page, "Attendance", "Mark complete");
    await expect(attendance).toHaveCount(0);
    await assignmentFilter(page, "All").click();
    await expect(attendance).toBeVisible();
    await expect(assignmentRow(page, "Participation")).toContainText("Graded");
    await expect(assignmentRow(page, "Group network report")).toContainText("Submitted");

    await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
    await page.getByRole("button", { name: /^Networks/ }).first().click();
    const course = page.getByRole("dialog", { name: "Networks" });
    const unfinished = course.getByRole("region", { name: /incomplete assignments/i });
    await expect(unfinished.getByRole("button", { name: /^Lab observation/ })).toBeVisible();
    await expect(unfinished.getByRole("button")).toHaveCount(1);
    await course.getByRole("button", { name: "Assignments 4" }).click();
    const list = page.getByRole("dialog", { name: "Assignments" });
    await expect(list.getByRole("button", { name: /^Participation/ })).toContainText("Graded");
    const attendanceInCourse = list.getByRole("button", { name: /^Attendance/ });
    await expect(attendanceInCourse).toBeVisible();
    await expect(attendanceInCourse).not.toContainText(/submitted/i);

    statuses.set(32, status("<strong>0</strong> / 100"));
    statuses.set(34, status());
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.getByRole("navigation").getByRole("button", { name: "Home", exact: true }).click();
    await page.keyboard.press("Control+r");
    await expect(attendance).toContainText("Graded");
    await expect(attendance).not.toContainText(/submitted/i);
    await assignmentFilter(page, "Incomplete").click();
    await expect(attendance).toHaveCount(0);
    await expect(assignmentRow(page, "Lab observation")).toBeVisible();
  }, testInfo, options);

  schoolHandler.respond = backendHandler.respond = request => request.destroy();
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await expect(assignmentRow(page, "Lab observation")).toBeVisible();
    await expect(assignmentRow(page, "Attendance")).toHaveCount(0);
    await assignmentFilter(page, "All").click();
    await expect(assignmentRow(page, "Attendance")).toContainText("Graded");
  }, testInfo, options);
});
