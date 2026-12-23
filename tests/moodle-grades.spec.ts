import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { signInToSchool } from "./fixtures/sign-in";
import { fakeTimetable } from "./fixtures/timetable";

test.use({ systemLanguages: ["en-US"] });

test("the course shows the student's published Moodle grades and course total", async ({
  page, desktop, schoolOrigin, schoolHandler, backendHandler,
}) => {
  const roster = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
  const moodle = fakeAssignmentSchool();
  let total = 76.5;
  let assignmentsRequested = 0;
  schoolHandler.respond = async (request, response) => {
    if (!request.url?.startsWith("/webservice/")) return roster(request, response);
    if (request.url.includes("mod_assign_get_assignments")) assignmentsRequested++;
    if (!request.url.includes("gradereport_user_get_grade_items")) return moodle(request, response);
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const fields = new URLSearchParams(Buffer.concat(chunks).toString());
    if (fields.get("courseid") !== "3" || fields.get("userid") !== "42" ||
        fields.get("wstoken") !== "fixture-webservice-token") return response.writeHead(400).end();
    const lab = { id: 1, itemtype: "mod", itemname: "Lab &amp; quiz", graderaw: 0, gradeformatted: "<b>0</b>", grademax: 10,
      cmid: 4102, itemmodule: "quiz", feedback: "<p>Review the <strong>routing table</strong>.</p>" };
    return response.end(JSON.stringify({ usergrades: [
      { userid: 13, gradeitems: [{ ...lab, itemname: "Another student" }] },
      { userid: 42, gradeitems: [
        lab, { ...lab, id: 2, itemtype: "course", gradeformatted: total.toFixed(2), graderaw: total, grademax: 100 },
        { ...lab, id: 3, itemtype: "category", itemname: "Midterm subtotal" },
        { ...lab, id: 4, gradeishidden: true, itemname: "Hidden exam" },
        { ...lab, id: 5, graderaw: null, itemname: "Unreleased quiz" },
      ] },
    ] }));
  };
  backendHandler.respond = fakeTeachingTerm;
  await signInToSchool(page);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  const entry = page.getByRole("region", { name: "Moodle" }).getByRole("button", { name: "Grades 1" });
  await expect(entry).toBeVisible();
  await entry.click();
  const report = page.getByRole("dialog", { name: /Moodle.*Grades/i });
  await expect(report).toContainText(/Total\s*76\.50\s*\/ 100/);
  await expect(report).toContainText(/Lab & quiz\s*0\s*\/ 10/);
  await expect(report).not.toContainText(/Another student|subtotal|Hidden exam|Unreleased quiz/);
  const row = report.getByRole("button", { name: "Lab & quiz" });
  const feedback = report.getByText("Review the routing table.", { exact: true });
  await expect(feedback).toBeHidden();
  await row.click();
  await expect(feedback).toBeVisible();
  await row.click();
  await expect(feedback).toBeHidden();
  await desktop.evaluate(({ shell }) => {
    shell.openExternal = async url => { Reflect.set(shell, "testOpenedUrl", url); };
  });
  await row.click({ button: "right" });
  const open = page.getByRole("menuitem", { name: "Open in Moodle" });
  await expect(open).toBeVisible();
  await open.click();
  await expect.poll(() => desktop.evaluate(({ shell }) => Reflect.get(shell, "testOpenedUrl")))
    .toBe(`${schoolOrigin}/mod/quiz/view.php?id=4102`);
  total = 87;
  const previousAssignments = assignmentsRequested;
  await page.keyboard.press("Control+r");
  await expect(report).toContainText("87.00");
  expect(assignmentsRequested).toBe(previousAssignments);
  const online = schoolHandler.respond;
  schoolHandler.respond = request => request.socket.destroy();
  await page.keyboard.press("Control+r");
  await expect(report.locator(".moodle-refresh-note button")).toHaveText("Unable to connect. Please check your network connection.");
  await expect(report).toContainText("87.00");
  schoolHandler.respond = online;
  await page.keyboard.press("Control+r");
  await expect(report.getByRole("alert")).toHaveCount(0);
  await report.getByRole("button", { name: "Back" }).click();
  await expect(entry).toBeFocused();
  await entry.click();
  await page.keyboard.press("Escape");
  await expect(entry).toBeFocused();
});
