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

for (const testKeystore of ["available", "unavailable"] as const) {
  test(`an expired course read with credential storage ${testKeystore}`, async ({
    desktopOptions, backendHandler, schoolHandler,
  }, testInfo) => {
    const token = "renewed-course-token";
    const roster = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
    const moodle = fakeAssignmentSchool({ replacementCourseToken: token });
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
      if (testKeystore === "unavailable") {
        await expect(course.getByRole("alert")).toContainText("Session expired");
        await course.getByRole("button", { name: "Sign in again" }).click();
        await expect(page.getByRole("textbox", { name: "Student ID" })).toBeVisible();
        return;
      }
      await course.getByRole("region", { name: "Moodle" }).getByRole("button", { name: "Assignments 1" }).click();
      await expect(page.getByRole("dialog", { name: "Assignments" }).getByRole("button", { name: /Group network report/ })).toBeVisible();
    }, testInfo, { ...desktopOptions, testKeystore });
  });
}
