import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { signInToSchool } from "./fixtures/sign-in";
import { fakeTimetable } from "./fixtures/timetable";

test.use({ systemLanguages: ["en-US"] });

test("a student can expand and collapse the Moodle summary within the selected course", async ({
  page, schoolHandler, backendHandler,
}) => {
  const roster = fakeTimetable("Networks", { term: "1142", courseNo: "CS5003701" });
  const moodle = fakeAssignmentSchool({ networkCourseNo: "CS5003701" });
  schoolHandler.respond = (request, response) =>
    request.url?.startsWith("/webservice/") ? moodle(request, response) : roster(request, response);
  backendHandler.respond = fakeTeachingTerm;
  await signInToSchool(page);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  const panel = page.getByRole("dialog", { name: "Networks" });
  const toggle = panel.getByText("Course summary", { exact: true });
  const introduction = panel.getByText("Routing & switching across networks.", { exact: true });
  await expect(introduction).toBeHidden();
  await toggle.click({ timeout: 5000 });
  await expect(introduction).toBeVisible();
  await toggle.click();
  await expect(introduction).toBeHidden();
  await expect(panel).toBeVisible();
});
