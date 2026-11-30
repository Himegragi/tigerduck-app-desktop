import { withDesktop } from "./fixtures/electron";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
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
  backendHandler.respond = (request, response) => {
    requests.push(request.url ?? "/");
    return fakeTeachingTerm(request, response);
  };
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
  schoolHandler.respond = request => request.socket.destroy();
  await page.keyboard.press("Control+r");
  await expect(list.getByRole("alert")).toHaveText("Unable to connect. Please check your network connection.");
  await expect(list.getByRole("button", { name: /New lab/ })).toBeVisible();
  schoolHandler.respond = online;
  await page.keyboard.press("Control+r");
  await expect(list.getByRole("alert")).toHaveCount(0);
});
