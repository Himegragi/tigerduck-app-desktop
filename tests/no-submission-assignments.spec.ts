import type { Page } from "@playwright/test";
import { withDesktop } from "./fixtures/electron";
import { assignmentFilter, assignmentRow, chooseAssignmentMenuEntry } from "./fixtures/home-assignments";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { signInToSchool } from "./fixtures/sign-in";
import { fakeTimetable } from "./fixtures/timetable";

test.use({ systemLanguages: ["en-US"] });

async function openCourseAssignments(page: Page, count: number) {
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  await page.getByRole("dialog", { name: "Networks" }).getByRole("button", { name: `Assignments ${count}` }).click();
  return page.getByRole("dialog", { name: "Assignments" });
}

test("the first partial Moodle refresh saves grades without recording a complete sync", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  schoolHandler.respond = fakeAssignmentSchool({
    assignmentStatus: new Map([[32, { feedback: { gradefordisplay: "0 / 100" } }]]),
    droppedAssignmentStatuses: new Set([31]),
    extraNetworkAssignments: [{ id: 32, cmid: 4032, name: "Participation", duedate: 0, nosubmissions: 1 }],
  });
  backendHandler.respond = fakeTeachingTerm;
  const options = { ...desktopOptions, testKeystore: "available" as const };
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await signInToSchool(page);
    await assignmentFilter(page, "All").click();
    await expect(assignmentRow(page, "Participation")).toContainText("Submitted");
    const moodleStatus = await page.evaluate(async () => (await window.tigerDuck.getSyncStatus()).services.moodle);
    expect(moodleStatus.state).toBe("failed");
    expect(moodleStatus.lastSyncedAt).toBeUndefined();
  }, testInfo, options);

  schoolHandler.respond = backendHandler.respond = request => request.socket.destroy();
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await assignmentFilter(page, "All").click();
    await expect(assignmentRow(page, "Participation")).toContainText("Submitted");
    expect(await page.evaluate(async () => (await window.tigerDuck.getCachedAssignments())?.lastUpdatedAt)).toBeNull();
  }, testInfo, options);
});

test("a partial grade refresh survives offline and a later blank clears completion", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  const roster = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
  const statuses = new Map<number, unknown>([[32, { feedback: { gradefordisplay: "0 / 100" } }]]);
  const moodle = fakeAssignmentSchool({
    assignmentStatus: statuses,
    extraNetworkAssignments: ["Attendance", "Participation"].map((name, index) => ({
      id: 32 + index, cmid: 4032 + index, name, duedate: 0, nosubmissions: 1,
    })),
  });
  const online: typeof schoolHandler.respond = (request, response) =>
    request.url?.startsWith("/webservice/") ? moodle(request, response) : roster(request, response);
  schoolHandler.respond = online;
  backendHandler.respond = fakeTeachingTerm;
  const options = { ...desktopOptions, testKeystore: "available" as const };
  // Completion is checked independently of the wording of the status badge.
  const complete = /Graded|Submitted/;
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await signInToSchool(page);
    await expect(assignmentRow(page, "Participation")).toBeVisible();
    await assignmentFilter(page, "All").click();
    const attendance = assignmentRow(page, "Attendance");
    const participation = assignmentRow(page, "Participation");
    await expect(attendance).toContainText(complete);
    await expect(participation).not.toContainText(complete);

    statuses.set(32, { exception: "moodle_exception", errorcode: "sitemaintenance" });
    statuses.set(33, { feedback: { gradefordisplay: "0 / 100" } });
    await page.keyboard.press("Control+r");
    await expect(participation).toContainText(complete);
    await expect(attendance).toContainText(complete);
    const list = await openCourseAssignments(page, 3);
    for (const name of ["Attendance", "Participation"]) {
      await expect(list.getByRole("button", { name: new RegExp(`^${name}`) })).toContainText(complete);
    }
  }, testInfo, options);

  schoolHandler.respond = backendHandler.respond = request => request.destroy();
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await assignmentFilter(page, "All").click();
    for (const name of ["Participation", "Attendance"]) {
      await expect(assignmentRow(page, name)).toContainText(complete);
    }
    const list = await openCourseAssignments(page, 3);
    for (const name of ["Attendance", "Participation"]) {
      await expect(list.getByRole("button", { name: new RegExp(`^${name}`) })).toContainText(complete);
    }

    statuses.set(32, { feedback: { gradefordisplay: "" } });
    schoolHandler.respond = online;
    backendHandler.respond = fakeTeachingTerm;
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.getByRole("navigation").getByRole("button", { name: "Home", exact: true }).click();
    await page.keyboard.press("Control+r");
    await assignmentFilter(page, "Incomplete").click();
    await expect(assignmentRow(page, "Attendance")).toBeVisible();
    await expect(assignmentRow(page, "Participation")).toHaveCount(0);
    const recovered = await openCourseAssignments(page, 3);
    await expect(recovered.getByRole("button", { name: /^Attendance/ })).not.toContainText(complete);
    await expect(recovered.getByRole("button", { name: /^Participation/ })).toContainText(complete);
  }, testInfo, options);
});

test("a dropped status preserves cached completion and saves the grades Moodle returns", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  const roster = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
  const zeroGrade = { feedback: { gradefordisplay: "0 / 100" } };
  const statuses = new Map<number, unknown>([[32, zeroGrade]]);
  const droppedAssignmentStatuses = new Set<number>();
  const extraNetworkAssignments = ["Attendance", "Participation"].map((name, index) => ({
    id: 32 + index, cmid: 4032 + index, name, duedate: 0, nosubmissions: 1,
  }));
  const moodle = fakeAssignmentSchool({
    assignmentStatus: statuses,
    droppedAssignmentStatuses,
    extraNetworkAssignments,
  });
  schoolHandler.respond = (request, response) =>
    request.url?.startsWith("/webservice/") ? moodle(request, response) : roster(request, response);
  backendHandler.respond = fakeTeachingTerm;
  const options = { ...desktopOptions, testKeystore: "available" } as const;
  const complete = /Graded|Submitted/;
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await signInToSchool(page);
    await expect(assignmentRow(page, "Participation")).toBeVisible();
    await assignmentFilter(page, "All").click();
    await expect(assignmentRow(page, "Attendance")).toContainText(complete);
    await expect(assignmentRow(page, "Participation")).not.toContainText(complete);

    droppedAssignmentStatuses.add(32);
    droppedAssignmentStatuses.add(34);
    extraNetworkAssignments.push({ id: 34, cmid: 4034, name: "Lab observation", duedate: 0, nosubmissions: 1 });
    statuses.set(33, zeroGrade);
    await page.keyboard.press("Control+r");
    await expect(assignmentRow(page, "Participation")).toContainText(complete);
    await expect(assignmentRow(page, "Attendance")).toContainText(complete);
    const list = await openCourseAssignments(page, 4);
    await expect(list.getByRole("button", { name: /^Participation/ })).toContainText(complete);
  }, testInfo, options);

  schoolHandler.respond = backendHandler.respond = request => request.socket.destroy();
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await assignmentFilter(page, "All").click();
    for (const name of ["Attendance", "Participation"]) {
      await expect(assignmentRow(page, name)).toContainText(complete);
    }
    const observation = assignmentRow(page, "Lab observation");
    await expect(observation).toBeVisible();
    await expect(observation).not.toContainText(complete);
    const list = await openCourseAssignments(page, 4);
    for (const name of ["Attendance", "Participation"]) {
      await expect(list.getByRole("button", { name: new RegExp(`^${name}`) })).toContainText(complete);
    }
  }, testInfo, options);
});

test("assignments without uploads stay incomplete until Moodle displays a grade", async ({
  desktopOptions, schoolHandler, backendHandler, schoolOrigin,
}, testInfo) => {
  const time = Date.parse("2026-07-01T10:00:00Z");
  const due = time / 1000 + 30;
  const cutoff = due + 60;
  const expectBadge = expect.configure({ soft: true, timeout: 1500 });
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
      id: 32 + index, cmid: 4032 + index, name, duedate: due, cutoffdate: cutoff, nosubmissions: 1,
    })),
  });
  const statusReads: string[] = [];
  schoolHandler.respond = (request, response) => {
    if (!request.url?.startsWith("/webservice/")) return roster(request, response);
    if (new URL(request.url, schoolOrigin).searchParams.get("wsfunction") === "mod_assign_get_submission_status") {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        const fields = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
        statusReads.push(fields.get("assignid") ?? "");
      });
    }
    return moodle(request, response);
  };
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
    expect(statusReads).toEqual(expect.arrayContaining(["32", "33", "34"]));
    await expect(attendance).not.toContainText(/Overdue|Submitted/);
    // Cross the due date, then the separate cutoff without closing submissions.
    for (const step of ["due date", "cutoff"]) {
      await test.step(step, async () => {
        await page.clock.fastForward(60_000);
        await expect(attendance.getByText("Overdue", { exact: true })).toBeVisible();
        await expect(attendance).not.toContainText(/Submitted|submission closed/);
      });
    }

    await desktop.evaluate(({ shell }) => {
      shell.openExternal = async url => { Reflect.set(shell, "testOpenedUrl", url); };
    });
    await attendance.click();
    await expect.poll(() => desktop.evaluate(({ shell }) => Reflect.get(shell, "testOpenedUrl")))
      .toBe(`${schoolOrigin}/mod/assign/view.php?id=4032`);
    await chooseAssignmentMenuEntry(page, "Attendance", "Mark complete");
    await expect(attendance).toHaveCount(0);
    await assignmentFilter(page, "All").click();
    await expect(attendance.getByText("Mark as complete", { exact: true })).toBeVisible();
    // Chromium scrolls an offscreen row into view on Shift+F10. That scroll dismisses the menu.
    await attendance.scrollIntoViewIfNeeded();
    await expect(attendance).toBeInViewport({ ratio: 1 });
    await attendance.focus();
    await page.keyboard.press("Shift+F10");
    const undo = page.getByRole("menu", { name: "Attendance", exact: true });
    const undoItem = undo.getByRole("menuitem", { name: "Undo mark as complete", exact: true });
    await expect(undoItem).toBeVisible();
    await undoItem.press("Enter");
    await assignmentFilter(page, "Incomplete").click();
    await expect(attendance.getByText("Overdue", { exact: true })).toBeVisible();
    await assignmentFilter(page, "All").click();
    await expectBadge(assignmentRow(page, "Participation").getByText("Submitted", { exact: true }), "Home badge").toBeVisible();
    await expect(assignmentRow(page, "Group network report")).toContainText("Submitted");

    await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
    await page.getByRole("button", { name: /^Networks/ }).first().click();
    const course = page.getByRole("dialog", { name: "Networks" });
    const unfinished = course.getByRole("region", { name: /incomplete assignments/i });
    await expect(unfinished.getByRole("button", { name: /^Lab observation/ })).toBeVisible();
    await expect(unfinished.getByRole("button", { name: /^Attendance/ })).toBeVisible();
    await expect(unfinished.getByRole("button")).toHaveCount(2);
    await course.getByRole("button", { name: "Assignments 4" }).click();
    const list = page.getByRole("dialog", { name: "Assignments" });
    await expectBadge(list.getByRole("button", { name: /^Participation/ }).getByText("Submitted", { exact: true }), "Course badge").toBeVisible();
    const attendanceInCourse = list.getByRole("button", { name: /^Attendance/ });
    await expect(attendanceInCourse).toBeVisible();
    await expect(attendanceInCourse).not.toContainText(/submitted/i);
    await desktop.evaluate(({ shell }) => Reflect.deleteProperty(shell, "testOpenedUrl"));
    await attendanceInCourse.click();
    await expect.poll(() => desktop.evaluate(({ shell }) => Reflect.get(shell, "testOpenedUrl")))
      .toBe(`${schoolOrigin}/mod/assign/view.php?id=4032`);

    statuses.set(32, status("<strong>0</strong> / 100"));
    statuses.set(34, status());
    statusReads.length = 0;
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.getByRole("navigation").getByRole("button", { name: "Home", exact: true }).click();
    await page.keyboard.press("Control+r");
    await expectBadge(attendance.getByText("Submitted", { exact: true }), "Zero grade on Home").toBeVisible();
    expect(statusReads).toEqual(expect.arrayContaining(["32", "33", "34"]));
    await assignmentFilter(page, "Incomplete").click();
    await expect(attendance).toHaveCount(0);
    await expect(assignmentRow(page, "Lab observation")).toBeVisible();
    const refreshed = await openCourseAssignments(page, 4);
    await expectBadge(refreshed.getByRole("button", { name: /^Attendance/ }).getByText("Submitted", { exact: true }), "Zero grade in course").toBeVisible();
    await expect(refreshed.getByRole("button", { name: /^Lab observation/ })).not.toContainText(/submitted/i);
  }, testInfo, options);

  schoolHandler.respond = backendHandler.respond = request => request.destroy();
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await expect(assignmentRow(page, "Lab observation")).toBeVisible();
    await expect(assignmentRow(page, "Attendance")).toHaveCount(0);
    await assignmentFilter(page, "All").click();
    await expectBadge(assignmentRow(page, "Attendance").getByText("Submitted", { exact: true }), "Offline Home badge").toBeVisible();
    const list = await openCourseAssignments(page, 4);
    await expectBadge(list.getByRole("button", { name: /^Attendance/ }).getByText("Submitted", { exact: true }), "Offline course badge").toBeVisible();
    await expect(list.getByRole("button", { name: /^Lab observation/ })).not.toContainText(/submitted/i);
  }, testInfo, options);
});
