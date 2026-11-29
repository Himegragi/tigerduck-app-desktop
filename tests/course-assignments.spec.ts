import { assignmentTitles } from "./fixtures/home-assignments";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { signInToSchool } from "./fixtures/sign-in";
import { fakeTimetable } from "./fixtures/timetable";

test.use({ systemLanguages: ["en-US"] });

test("a course lists its unfinished assignments in due order and opens the selected one in Moodle", async ({
  desktop, page, schoolOrigin, schoolHandler, backendHandler,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.clock.setFixedTime(new Date("2026-04-01T12:00:00+08:00"));
  const roster = fakeTimetable("Physics", {
    term: "1142",
    extraCourses: [{ courseNo: "CS200001", courseName: "Networks", node: "T1", room: "TR-101" }],
  });
  const extra = (id: number, name: string, duedate = 0) =>
    ({ id, cmid: 1000 + id, name, duedate, nosubmissions: 0 });
  const moodle = fakeAssignmentSchool({ extraNetworkAssignments: [
    extra(32, "Lab notes"), extra(33, "Packet capture", 1_700_000_000),
    extra(34, "Team exercise"), extra(35, "Optional reading"),
    extra(36, "Routing plan", 2_200_000_000),
  ] });
  schoolHandler.respond = (request, response) =>
    request.url?.startsWith("/webservice/") ? moodle(request, response) : roster(request, response);
  backendHandler.respond = (request, response) => {
    if (request.url === "/v4/sync/full") return response.end(JSON.stringify({
      current_revision: 1, courses: [], course_overrides: [], assignments: [],
      assignment_overrides: [
        { moodle_assignment_id: 34, local_status: "locally_completed" },
        { moodle_assignment_id: 35, local_status: "archived" },
      ],
    }));
    if (request.url === "/v4/sync/revision") return response.end('{"revision":1}');
    return fakeTeachingTerm(request, response);
  };
  await signInToSchool(page);
  await expect(assignmentTitles(page)).toHaveText(["Packet capture", "Graph traversal", "Routing plan", "Lab notes"]);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  const panel = page.getByRole("dialog", { name: "Networks" });
  const section = panel.getByRole("region", { name: /incomplete assignments/i });
  await expect(section.getByRole("button")).toHaveCount(3);
  await expect(section.getByRole("button").first()).toContainText("Packet capture");
  await expect(section.getByRole("button").last()).toContainText("Lab notes");
  const overdueColor = "rgb(215, 0, 21)";
  await expect(section.getByText("Due: 11/15", { exact: true })).toHaveCSS("color", overdueColor);
  const futureDeadline = section.getByRole("button", { name: /^Routing plan/ }).getByText(/^Due:/);
  await expect(futureDeadline).not.toHaveCSS("color", overdueColor);
  await expect(section.getByRole("button").last()).toContainText("Due: —");

  await desktop.evaluate(({ shell }) => {
    shell.openExternal = async (url) => { Reflect.set(shell, "testOpenedUrl", url); };
  });
  await section.getByRole("button", { name: /^Routing plan/ }).click();
  await expect.poll(() => desktop.evaluate(({ shell }) => Reflect.get(shell, "testOpenedUrl")))
    .toBe(`${schoolOrigin}/mod/assign/view.php?id=1036`);

  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /^Physics/ }).first().click();
  await expect(page.getByRole("dialog", { name: "Physics" })).toBeVisible();
  await expect(page.getByRole("region", { name: /incomplete assignments/i })).toHaveCount(0);
});
