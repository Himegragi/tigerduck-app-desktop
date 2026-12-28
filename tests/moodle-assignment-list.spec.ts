import { withDesktop } from "./fixtures/electron";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { quiet } from "./fixtures/window-return";
import { signInToSchool } from "./fixtures/sign-in";
import { fakeTimetable } from "./fixtures/timetable";

test.use({ systemLanguages: ["en-US"] });

test("Moodle lists all assignments for the selected course and returns to its details", async ({
  desktop, page, schoolOrigin, schoolHandler, backendHandler,
}) => {
  const roster = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
  const moodle = fakeAssignmentSchool({ extraNetworkAssignments: [
    { id: 32, cmid: 4032, name: "Lab instructions", duedate: 0, nosubmissions: 1 },
  ] });
  schoolHandler.respond = (request, response) =>
    request.url?.startsWith("/webservice/") ? moodle(request, response) : roster(request, response);
  backendHandler.respond = fakeTeachingTerm;
  await desktop.evaluate(({ shell }) => {
    shell.openExternal = async url => { Reflect.set(shell, "testOpenedUrl", url); };
  });
  await signInToSchool(page);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  const course = page.getByRole("dialog", { name: "Networks" });
  const entry = course.getByRole("region", { name: "Moodle" }).getByRole("button", { name: "Assignments 2" });
  await entry.click();
  const list = page.getByRole("dialog", { name: "Assignments" });
  await expect(list.getByRole("button", { name: /Group network report/ })).toContainText(/Submitted/i);
  await list.getByRole("button", { name: /^Lab instructions/ }).click();
  await expect.poll(() => desktop.evaluate(({ shell }) => Reflect.get(shell, "testOpenedUrl")))
    .toBe(`${schoolOrigin}/mod/assign/view.php?id=4032`);
  await list.getByRole("button", { name: "Back" }).click();
  await expect(entry).toBeFocused();
  await entry.click();
  await page.keyboard.press("Escape");
  await expect(entry).toBeFocused();
});

for (const read of ["load", "refresh"]) {
  for (const testKeystore of ["available", "unavailable"] as const) {
    test(`an expired course ${read} with credential storage ${testKeystore}`, async ({
      desktopOptions, backendHandler, schoolHandler,
    }, testInfo) => {
      const token = "renewed-course-token";
      const roster = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
      let moodle = fakeAssignmentSchool({ replacementCourseToken: read === "load" ? token : "" });
      schoolHandler.respond = (request, response) =>
        request.url?.startsWith("/webservice/") || request.url === "/mobile-result"
          ? moodle(request, response) : roster(request, response);
      backendHandler.respond = fakeTeachingTerm;
      await withDesktop(async desktop => {
        const page = await desktop.firstWindow();
        await signInToSchool(page);
        await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
        await page.getByRole("button", { name: /^Networks/ }).first().click();
        const course = page.getByRole("dialog", { name: "Networks" });
        let panel = course;
        if (read === "refresh") {
          await course.getByRole("button", { name: "Assignments 1" }).click();
          panel = page.getByRole("dialog", { name: "Assignments" });
          moodle = fakeAssignmentSchool({ webserviceToken: token, reportTitle: "Revised report" });
          await page.keyboard.press("Control+r");
        }
        if (testKeystore === "unavailable") {
          // Mac's assignment list says nothing of a failed update; the course keeps the way to sign in.
          if (read === "refresh") {
            await page.waitForTimeout(1000);
            await expect(panel.getByRole("alert")).toHaveCount(0);
            await page.keyboard.press("Escape");
            panel = course;
          }
          await expect(panel.getByRole("alert")).toContainText("Session expired");
          await panel.getByRole("button", { name: "Sign in again" }).click();
          await expect(page.getByRole("textbox", { name: "Student ID" })).toBeVisible();
          return;
        }
        if (read === "refresh") {
          await expect(panel.getByRole("button", { name: /Revised report/ })).toBeVisible();
          return;
        }
        await course.getByRole("region", { name: "Moodle" }).getByRole("button", { name: "Assignments 1" }).click();
        await expect(page.getByRole("dialog", { name: "Assignments" }).getByRole("button", { name: /Group network report/ })).toBeVisible();
      }, testInfo, { ...desktopOptions, testKeystore });
    });
  }
}

test("Ctrl+R refreshes only the open Moodle assignment list", async ({ page, schoolHandler, backendHandler }) => {
  const roster = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
  const extraNetworkAssignments: { id: number; cmid: number; name: string; duedate: number; nosubmissions: number }[] = [];
  const moodle = fakeAssignmentSchool({ extraNetworkAssignments });
  const requests: string[] = [];
  schoolHandler.respond = (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    requests.push(url.searchParams.get("wsfunction") ?? url.pathname);
    return url.pathname.startsWith("/webservice/") ? moodle(request, response) : roster(request, response);
  };
  // Only the school's requests are counted: TigerSync and others ask the backend on their own at any time.
  backendHandler.respond = fakeTeachingTerm;
  await signInToSchool(page);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  await page.getByRole("region", { name: "Moodle" }).getByRole("button", { name: "Assignments 1" }).click();
  const list = page.getByRole("dialog", { name: "Assignments" });
  await expect(list.getByRole("button", { name: /Group network report/ })).toBeVisible();
  extraNetworkAssignments.push({ id: 32, cmid: 4032, name: "New lab", duedate: 0, nosubmissions: 1 });
  requests.length = 0;
  await page.keyboard.press("Control+r");
  await expect(list.getByRole("button", { name: /New lab/ })).toBeVisible();
  expect(requests).toEqual(["mod_assign_get_assignments"]);

  const online = schoolHandler.respond;
  let lost = 0;
  schoolHandler.respond = request => { lost++; request.socket.destroy(); };
  await page.keyboard.press("Control+r");
  await expect.poll(() => lost).toBeGreaterThan(0);
  // Long enough for the failure to reach the page. Mac's list says nothing of it (MoodleAssignmentsView.swift).
  await page.waitForTimeout(2000);
  await expect(list.getByRole("alert")).toHaveCount(0);
  await expect(list.getByRole("button", { name: /New lab/ })).toBeVisible();
  schoolHandler.respond = online;
});

test("a scheduled course refresh shows the fresh grade when another status is dropped", async ({
  page, schoolHandler, backendHandler,
}) => {
  const roster = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
  const droppedAssignmentStatuses = new Set<number>();
  const assignmentStatus = new Map<number, unknown>();
  const moodle = fakeAssignmentSchool({
    extraNetworkAssignments: [{ id: 32, cmid: 4032, name: "Participation", duedate: 0, nosubmissions: 1 }],
    droppedAssignmentStatuses,
    assignmentStatus,
  });
  const requests: { at: number }[] = [];
  schoolHandler.respond = (request, response) => {
    requests.push({ at: Date.now() });
    return request.url?.startsWith("/webservice/") ? moodle(request, response) : roster(request, response);
  };
  backendHandler.respond = fakeTeachingTerm;
  await signInToSchool(page);
  await page.clock.install();
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  await page.getByRole("region", { name: "Moodle" }).getByRole("button", { name: "Assignments 2" }).click();
  const list = page.getByRole("dialog", { name: "Assignments" });
  const report = list.getByRole("button", { name: /^Group network report/ });
  const participation = list.getByRole("button", { name: /^Participation/ });
  const alert = list.getByRole("alert");
  await expect(report).toContainText("Submitted");
  await expect(participation).toBeVisible();
  await expect(participation).not.toContainText("Submitted");
  await expect(alert).toHaveCount(0);

  // A refresh asked for while the opening's own still runs would share it.
  await quiet(requests);
  await page.evaluate(() => window.dispatchEvent(new FocusEvent("focus")));
  droppedAssignmentStatuses.add(31);
  assignmentStatus.set(32, { feedback: { gradefordisplay: "0 / 100" } });
  await page.clock.fastForward(60_000);
  await expect(participation).toContainText("Submitted");
  await expect(report).toContainText("Submitted");
  await expect(alert).toHaveCount(0);
});

test("a course opened while its assignments are still being read shows their status once Moodle answers", async ({
  page, schoolHandler, backendHandler,
}) => {
  const roster = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
  const moodle = fakeAssignmentSchool();
  const held: (() => void)[] = [];
  let holding = true;
  schoolHandler.respond = (request, response) => {
    if (!request.url?.startsWith("/webservice/")) return roster(request, response);
    if (holding && request.url.includes("mod_assign_get_submission_status")) held.push(() => void moodle(request, response));
    else return moodle(request, response);
  };
  backendHandler.respond = fakeTeachingTerm;
  await signInToSchool(page);
  await expect.poll(() => held.length).toBeGreaterThan(0);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  // Long enough for the course to read whatever it does not hold back.
  await page.waitForTimeout(1000);
  holding = false;
  held.forEach(answer => answer());
  await page.getByRole("region", { name: "Moodle" }).getByRole("button", { name: "Assignments 1" }).click();
  await expect(page.getByRole("dialog", { name: "Assignments" }).getByRole("button", { name: /^Group network report/ }))
    .toContainText("Submitted");
});

for (const dropStatus of [false, true]) {
  const scenario = dropStatus ? "after a partial status round" : "after a successful status round";
  test(`a scheduled course refresh keeps displayed rows when the follow-up list drops ${scenario}`, async ({
    page, schoolHandler, backendHandler,
  }) => {
    const roster = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
    const droppedAssignmentStatuses = new Set<number>();
    const assignmentStatus = new Map<number, unknown>();
    const moodle = fakeAssignmentSchool({
      extraNetworkAssignments: [{ id: 32, cmid: 4032, name: "Participation", duedate: 0, nosubmissions: 1 }],
      droppedAssignmentStatuses,
      assignmentStatus,
    });
    let observeFollowUp = false;
    let dropFollowUp = false;
    let sawStatusRequest = false;
    let followUpReads = 0;
    const requests: { at: number }[] = [];
    schoolHandler.respond = (request, response) => {
      requests.push({ at: Date.now() });
      const url = new URL(request.url ?? "/", "http://localhost");
      if (!url.pathname.startsWith("/webservice/")) return roster(request, response);
      const method = url.searchParams.get("wsfunction");
      if (observeFollowUp && method === "mod_assign_get_submission_status") sawStatusRequest = true;
      // The scheduled refresh reads the bulk list before statuses. The next list read is the follow-up.
      if (sawStatusRequest && method === "mod_assign_get_assignments") {
        sawStatusRequest = false;
        followUpReads++;
        if (dropFollowUp) {
          request.socket.destroy();
          return;
        }
      }
      return moodle(request, response);
    };
    backendHandler.respond = fakeTeachingTerm;
    await signInToSchool(page);
    await page.clock.install();
    await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
    await page.getByRole("button", { name: /^Networks/ }).first().click();
    await page.getByRole("region", { name: "Moodle" }).getByRole("button", { name: "Assignments 2" }).click();
    const list = page.getByRole("dialog", { name: "Assignments" });
    const report = list.getByRole("button", { name: /^Group network report/ });
    const participation = list.getByRole("button", { name: /^Participation/ });
    const alert = list.getByRole("alert");
    await expect(report).toContainText("Submitted");
    await expect(participation).toBeVisible();
    await expect(participation).not.toContainText("Submitted");
    await expect(alert).toHaveCount(0);

    // A refresh asked for while the opening's own still runs would share it.
    await quiet(requests);
    await page.evaluate(() => window.dispatchEvent(new FocusEvent("focus")));
    if (dropStatus) droppedAssignmentStatuses.add(31);
    assignmentStatus.set(32, { feedback: { gradefordisplay: "0 / 100" } });
    observeFollowUp = true;
    dropFollowUp = true;
    for (const attempt of [1, 2]) {
      await page.clock.fastForward(60_000);
      await expect.poll(() => followUpReads).toBe(attempt);
      await page.waitForTimeout(1000);
      await expect(alert).toHaveCount(0);
      await expect(report).toContainText("Submitted");
      await expect(participation).toBeVisible();
      await expect(participation).not.toContainText("Submitted");
    }

    dropFollowUp = false;
    droppedAssignmentStatuses.clear();
    await page.clock.fastForward(60_000);
    await expect(participation).toContainText("Submitted");
    await expect(report).toContainText("Submitted");
    await expect(alert).toHaveCount(0);
    expect(followUpReads).toBe(3);

    assignmentStatus.set(32, { feedback: { gradefordisplay: "" } });
    await page.clock.fastForward(60_000);
    await expect.poll(() => followUpReads).toBe(4);
    await expect(participation).toBeVisible();
    await expect(participation).not.toContainText("Submitted");
    await expect(alert).toHaveCount(0);
  });
}

test("the open assignment list refreshes after a minute and keeps its rows on failure", async ({
  page, schoolHandler, backendHandler,
}) => {
  test.slow(); // Over 10 seconds of real time even on an idle computer.
  const roster = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
  let moodle = fakeAssignmentSchool();
  let failing = false;
  const requests: { at: number }[] = [];
  schoolHandler.respond = (request, response) => {
    if (!request.url?.startsWith("/webservice/")) return roster(request, response);
    if (request.url.includes("mod_assign_get_assignments")) requests.push({ at: Date.now() });
    if (failing) return response.writeHead(503).end();
    return moodle(request, response);
  };
  backendHandler.respond = fakeTeachingTerm;
  await signInToSchool(page);
  await page.clock.install();
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  const entry = page.getByRole("region", { name: "Moodle" }).getByRole("button", { name: "Assignments 1" });
  await entry.click();
  const list = page.getByRole("dialog", { name: "Assignments" });
  const row = list.getByRole("button", { name: /Updated report/ });
  await page.evaluate(() => window.dispatchEvent(new FocusEvent("focus")));
  await page.clock.fastForward(30_000);
  moodle = fakeAssignmentSchool({ reportTitle: "Manually refreshed" });
  await page.keyboard.press("Control+r");
  await expect(list.getByRole("button", { name: /Manually refreshed/ })).toBeVisible();
  const afterManual = requests.length;
  moodle = fakeAssignmentSchool({ reportTitle: "Updated report", reportSubmitted: false });
  await page.clock.fastForward(30_000);
  await quiet(requests);
  expect(requests).toHaveLength(afterManual);
  await page.clock.fastForward(30_000);
  await expect(row).toBeVisible();
  await expect(row).not.toContainText(/Submitted/i);

  failing = true;
  await page.clock.fastForward(60_000);
  // The scheduled refresh first waits through the shared Moodle assignment retry intervals.
  await quiet(requests);
  await expect(list.getByRole("alert")).toHaveCount(0);
  await expect(row).toBeVisible();
  failing = false;
  moodle = fakeAssignmentSchool({ reportTitle: "Recovered report" });
  await page.clock.fastForward(60_000);
  await expect(list.getByRole("button", { name: /Recovered report/ })).toBeVisible();

  const afterRecovery = requests.length;
  await page.evaluate(() => window.dispatchEvent(new FocusEvent("blur")));
  await page.clock.fastForward(30_000);
  await page.evaluate(() => window.dispatchEvent(new FocusEvent("focus")));
  await quiet(requests);
  expect(requests).toHaveLength(afterRecovery);
  await page.evaluate(() => window.dispatchEvent(new FocusEvent("blur")));
  await page.clock.fastForward(60_000);
  await quiet(requests);
  expect(requests).toHaveLength(afterRecovery);
  moodle = fakeAssignmentSchool({ reportTitle: "Back in focus" });
  await page.evaluate(() => window.dispatchEvent(new FocusEvent("focus")));
  await expect(list.getByRole("button", { name: /Back in focus/ })).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(entry).toBeFocused();
  // The course overview loads its incomplete assignments when it reopens.
  await quiet(requests);
  const afterLeaving = requests.length;
  await page.clock.fastForward(60_000);
  await quiet(requests);
  expect(requests).toHaveLength(afterLeaving);
  moodle = fakeAssignmentSchool({ reportTitle: "Reopened report" });
  await entry.click();
  await expect(list.getByRole("button", { name: /Reopened report/ })).toBeVisible();
});

test("a saved assignment copy that cannot be read does not keep the course's Moodle pages away", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  const roster = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
  const moodle = fakeAssignmentSchool();
  schoolHandler.respond = (request, response) =>
    request.url?.startsWith("/webservice/") ? moodle(request, response) : roster(request, response);
  backendHandler.respond = fakeTeachingTerm;
  await signInToSchool(page);
  await desktop.evaluate(() => {
    const files = process.getBuiltinModule("node:fs/promises") as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
    const readFile = files.readFile;
    files.readFile = (...args) => String(args[0]).replaceAll("\\", "/").endsWith("/assignments/1142cs200001.json")
      ? Promise.reject(Object.assign(new Error("fixture file failure"), { code: "EPERM" })) : readFile(...args);
  });
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  const course = page.getByRole("dialog", { name: "Networks" });
  await expect(course.getByRole("region", { name: "Moodle" }).getByRole("button", { name: "Assignments 1" })).toBeVisible();
});
