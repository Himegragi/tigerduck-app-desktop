import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { fakeStudentId } from "./fixtures/school-login";
import { signInToSchool } from "./fixtures/sign-in";
import { fakeTimetable } from "./fixtures/timetable";

test.use({ systemLanguages: ["en-US"] });

test("the detail panel opens the selected semester's Moodle course when enrolled", async ({
  desktop, page, schoolOrigin, schoolHandler, backendHandler,
}) => {
  const roster = fakeTimetable("Networks", {
    term: "1142", courseNo: "CS5003701",
    extraCourses: [{ courseNo: "CS300001", courseName: "History", node: "T1", room: "TR-101" }],
  });
  const moodle = fakeAssignmentSchool({ networkCourseNo: "CS5003701", reportSubmitted: false });
  schoolHandler.respond = (request, response) =>
    request.url?.startsWith("/webservice/") ? moodle(request, response) : roster(request, response);
  backendHandler.respond = fakeTeachingTerm;
  await desktop.evaluate(({ shell }) => {
    shell.openExternal = async url => { Reflect.set(shell, "testOpenedUrl", url); };
  });
  await signInToSchool(page);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  await page.getByRole("dialog", { name: "Networks" }).getByRole("button", { name: "Open in Moodle" }).click();
  await expect.poll(() => desktop.evaluate(({ shell }) => Reflect.get(shell, "testOpenedUrl")))
    .toBe(`${schoolOrigin}/course/view.php?id=3`);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /^History/ }).first().click();
  const history = page.getByRole("dialog", { name: "History" });
  await expect(history).toBeVisible();
  await expect(history.getByRole("button", { name: "Open in Moodle" })
    .waitFor({ state: "visible", timeout: 1000 })).rejects.toThrow(/Timeout/);
  await page.keyboard.press("Escape");

  const school = schoolHandler.respond;
  schoolHandler.respond = async (request, response) => {
    if (request.url !== "/QueryCourse/api//courses") return school(request, response);
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const { Semester, CourseNo } = JSON.parse(Buffer.concat(chunks).toString());
    return response.end(JSON.stringify([{ Semester, CourseNo, CourseName: CourseNo, Node: "W3" }]));
  };
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Add class table" }).click();
  const png = await readFile(resolve(__dirname, "fixtures/share-codes/SEVERAL_TERMS_WITH_SUMMER.png.base64"), "ascii");
  await (await chooser).setFiles({ name: "classmate.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  await page.getByRole("dialog").getByRole("button", { name: "Import", exact: true }).click();
  await page.getByRole("combobox").filter({ has: page.getByRole("option", { name: "1142" }) }).selectOption({ label: "1142" });
  const sharedCourse = page.getByRole("button", { name: /^CS5003701/ }).first();
  await sharedCourse.click({ button: "right" });
  await expect(page.getByRole("menu")).toHaveCount(0);
  const addCourse = page.getByRole("button", { name: "Add course", exact: true });
  await expect(addCourse).toHaveCount(0);
  await sharedCourse.click();
  const imported = page.getByRole("dialog", { name: "CS5003701" });
  await expect(imported).toBeVisible();
  // Enrollment lookup is asynchronous. Catch a button that appears after the panel opens.
  await expect(imported.getByRole("button", { name: "Open in Moodle" })
    .waitFor({ state: "visible", timeout: 1000 })).rejects.toThrow(/Timeout/);
  await expect(imported.getByRole("region", { name: "Moodle" })).toHaveCount(0);
  await expect(imported.getByRole("region", { name: /incomplete assignments/i })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Switch class table" }).click();
  await page.getByRole("menuitemradio", { name: fakeStudentId, exact: true }).click();
  await expect(addCourse).toBeEnabled();
  const ownCourse = page.getByRole("button", { name: /^Networks/ }).first();
  await ownCourse.click({ button: "right" });
  const menu = page.getByRole("menu");
  for (const name of ["Rename", "Edit color", "Ignore assignments", "Delete"]) {
    await expect(menu.getByRole("menuitem", { name, exact: true })).toBeEnabled();
  }
  await page.keyboard.press("Escape");
  await ownCourse.click();
  const own = page.getByRole("dialog", { name: "Networks" });
  await expect(own.getByRole("button", { name: "Open in Moodle" })).toBeEnabled();
  await expect(own.getByRole("button", { name: /^Group network report/ })).toBeEnabled();
});
