import { expect, test } from "./fixtures/network";
import { withFakeTigerDuckLogin } from "./fixtures/school-login";
import { signInToSchool } from "./fixtures/sign-in";
import { fakeTimetable, timetableCourseNo, timetableSemester } from "./fixtures/timetable";

test.use({ systemLanguages: ["en-US"] });

test("opens the school syllabus and returns through course details with Escape", async ({
  page, desktop, schoolHandler, backendHandler,
}) => {
  const roster = fakeTimetable("Physics", {
    extraCourses: [{ courseNo: "CS200001", courseName: "Networks", node: "T1", room: "TR-101" }],
  });
  let requestedEmpty = false;
  schoolHandler.respond = (request, response) => {
    const url = new URL(request.url!, "https://school.test");
    if (url.pathname !== "/querycourse/api/coursedetials") return roster(request, response);
    const query = url.searchParams;
    if (request.method !== "GET" || query.get("semester") !== timetableSemester ||
        query.get("language") !== "en" || request.headers.cookie || request.headers.authorization) {
      return response.writeHead(400).end();
    }
    if (query.get("course_no") === "CS200001") {
      requestedEmpty = true;
      return response.end(JSON.stringify([{ CourseObject: "  ", Instruction_1: 0, CourseURL: "about:blank" }]));
    }
    if (query.get("course_no") !== timetableCourseNo) return response.writeHead(404).end();
    response.end(JSON.stringify([{ CourseGrading: "Lab reports determine the grade.", CourseObject: "Explore motion.",
      Instruction_1: 75, Instruction_other: "Fieldwork 25%", CourseContent: "Kinematics and forces.",
      CourseTextbook: "Mechanics I", CourseRefbook: "Lab handbook", CourseNote: "Bring a calculator.",
      CoreAbility: "Design an experiment.", CourseURL: "https://physics.example.edu/labs" }]));
  };
  backendHandler.respond = withFakeTigerDuckLogin((_req, res) => res.writeHead(404).end());
  await signInToSchool(page);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: /^Physics/ }).first().click();
  const panel = page.getByRole("dialog");
  const entry = panel.getByRole("button", { name: /syllabus/i });
  await entry.click({ timeout: 5000 });
  await expect(panel).toContainText("Lab reports determine the grade.");
  await expect(panel).toContainText("Explore motion.");
  await expect(panel).toContainText("75%");
  await expect(panel).toContainText("Fieldwork");
  for (const [heading, body] of [[/content/i, "Kinematics and forces."], [/reference/i, "Lab handbook"],
    [/note/i, "Bring a calculator."], [/objective/i, "Design an experiment."]] as const) {
    await panel.getByText(heading, { exact: true }).click();
    await expect(panel.getByText(body, { exact: false })).toBeVisible();
  }
  await expect(panel.getByText(/Mechanics I/)).toBeVisible();
  await desktop.evaluate(({ shell }) => {
    shell.openExternal = async url => { Reflect.set(shell, "testOpenedUrl", url); };
  });
  await panel.getByRole("link", { name: /website/i }).click();
  await expect.poll(() => desktop.evaluate(({ shell }) => Reflect.get(shell, "testOpenedUrl")))
    .toBe("https://physics.example.edu/labs");
  await page.keyboard.press("Escape");
  await expect(panel).toHaveAccessibleName("Physics");
  await expect(entry).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  await expect.poll(() => requestedEmpty).toBe(true);
  await expect(panel).toHaveAccessibleName("Networks");
  await expect(entry).toHaveCount(0);
});
