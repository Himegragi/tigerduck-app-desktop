import type { Page } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { accountCacheKey } from "../src/main/account-cache-key";
import { desktopProfilePath, withDesktop } from "./fixtures/electron";
import { assignmentFilter, assignmentTitles, upcomingAssignments } from "./fixtures/home-assignments";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { pausePageClockAt } from "./fixtures/page-clock";
import { fakePassword, fakeStudentId } from "./fixtures/school-login";
import { signOutInSettings } from "./fixtures/settings";
import { signInToSchool, skipStartupLogin } from "./fixtures/sign-in";
import { quiet, switchAwayAndBack } from "./fixtures/window-return";

test.use({ systemLanguages: ["en-US"] });

async function setMark(page: Page, id: number, mark: "archived" | null) {
  await page.evaluate(([id, mark]) => window.tigerDuck.setAssignmentPersonalMark(id, mark), [id, mark] as const);
}

test("Home lists incomplete, all and ignored assignments from Moodle work and personal marks", async ({
  page, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = fakeTeachingTerm;
  schoolHandler.respond = fakeAssignmentSchool({ reportSubmitted: false });
  // The student ignores every assignment of the Networks course.
  const directory = desktopProfilePath(testInfo, "feature-cache", "personal", "timetable");
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, "course-overrides.json"), JSON.stringify({
    data: { owner: accountCacheKey(fakeStudentId), courses: {
      "client:1142:CS200001": { names: {}, ignoreAssignments: true },
    } },
    lastUpdatedAt: new Date().toISOString(),
  }));
  await signInToSchool(page);

  await expect(assignmentFilter(page, "Incomplete")).toHaveAttribute("aria-pressed", "true");
  await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);
  await assignmentFilter(page, "All").click();
  await expect(assignmentTitles(page)).toHaveText(["Graph traversal", "Group network report"]);
  await assignmentFilter(page, "Ignored").click();
  await expect(assignmentTitles(page)).toHaveText(["Group network report"]);

  await setMark(page, 11, "archived");
  await assignmentFilter(page, "Incomplete").click();
  await expect(upcomingAssignments(page).getByText("No incomplete assignments", { exact: true })).toBeVisible();
  await expect(assignmentTitles(page)).toHaveCount(0);
  await assignmentFilter(page, "Ignored").click();
  await expect(assignmentTitles(page)).toHaveText(["Graph traversal", "Group network report"]);
  await assignmentFilter(page, "All").click();
  await expect(assignmentTitles(page)).toHaveText(["Graph traversal", "Group network report"]);
});

test("clicking a Home assignment opens its Moodle activity page in the browser", async ({
  desktop, page, backendHandler, schoolHandler, schoolOrigin,
}) => {
  backendHandler.respond = fakeTeachingTerm;
  schoolHandler.respond = fakeAssignmentSchool();
  await desktop.evaluate(({ shell }) => {
    shell.openExternal = async (url) => { Reflect.set(shell, "testOpenedUrl", url); };
  });
  await signInToSchool(page);

  await upcomingAssignments(page).getByRole("button", { name: /^Graph traversal/ }).click();
  await expect.poll(() => desktop.evaluate(({ shell }) => Reflect.get(shell, "testOpenedUrl")))
    .toBe(`${schoolOrigin}/mod/assign/view.php?id=1011`);
});

test("Home shows no assignment list once the student signs out", async ({
  desktop, page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = fakeTeachingTerm;
  schoolHandler.respond = fakeAssignmentSchool();
  await signInToSchool(page);
  await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);

  await signOutInSettings(desktop, page);
  await skipStartupLogin(page);
  await page.getByRole("navigation").getByRole("button", { name: "Home", exact: true }).click();

  await expect(page.getByRole("heading", { name: "Not signed in", exact: true })).toBeVisible();
  await expect(upcomingAssignments(page)).toHaveCount(0);
  await expect(page.getByText("Graph traversal")).toHaveCount(0);
});

test("without a network Home keeps showing the assignments saved by the last refresh", async ({
  backendHandler, schoolHandler, backendOrigin, schoolOrigin, systemLanguages,
}, testInfo) => {
  const options = {
    systemLanguages,
    testEndpoints: { backend: backendOrigin, school: schoolOrigin },
    testKeystore: "available" as const,
  };
  backendHandler.respond = fakeTeachingTerm;
  schoolHandler.respond = fakeAssignmentSchool();
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await signInToSchool(page);
    await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);
  }, testInfo, options);

  backendHandler.respond = (request) => request.destroy();
  schoolHandler.respond = (request) => request.destroy();
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(assignmentFilter(page, "Incomplete")).toHaveAttribute("aria-pressed", "true");
    await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);
    await assignmentFilter(page, "All").click();
    await expect(assignmentTitles(page)).toHaveText(["Graph traversal", "Group network report"]);
  }, testInfo, options);
});

test("Home assignment rows show the course, status and due time like the Mac app, minute by minute", async ({
  page, backendHandler, schoolHandler,
}, testInfo) => {
  const time = Date.parse("2026-07-01T10:00:00Z");
  // The student renamed the Networks course in the class table.
  const directory = desktopProfilePath(testInfo, "feature-cache", "personal", "timetable");
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, "course-overrides.json"), JSON.stringify({
    data: { owner: accountCacheKey(fakeStudentId), courses: {
      "client:1142:CS200001": { names: { en: { value: "Computer Networks", editedAt: "2026-06-01T00:00:00Z" } } },
    } },
    lastUpdatedAt: new Date().toISOString(),
  }));
  await page.clock.install({ time });
  backendHandler.respond = fakeTeachingTerm;
  schoolHandler.respond = fakeAssignmentSchool({
    // Due 30 minutes past three days from now.
    graphDueAt: time / 1000 + 3 * 86_400 + 1800,
    // Due 2026-04-01 15:33:20 in Taipei, before the 2026-04-12 team submission.
    reportDueAt: 1_775_028_800,
  });
  await signInToSchool(page);
  await assignmentFilter(page, "All").click();

  const rows = upcomingAssignments(page).getByRole("listitem");
  const graph = rows.filter({ hasText: "Graph traversal" });
  const report = rows.filter({ hasText: "Group network report" });
  await expect(assignmentTitles(page)).toHaveText(["Graph traversal", "Group network report"]);
  await expect(graph.locator(".home-assignment-course")).toHaveText("Algorithms • CS100001");
  await expect(graph).toContainText("4 days later");
  await expect(report.locator(".home-assignment-course")).toHaveText("Computer Networks • CS200001");
  await expect(report).toContainText("Submitted late");
  await expect(report).toContainText("4/1 15:33:20");

  await page.clock.fastForward(60 * 60_000);
  await expect(graph).toContainText("72 hours later", { timeout: 1500 });
  await page.clock.fastForward(3 * 86_400_000);
  await expect(graph).toContainText("Overdue", { timeout: 1500 });
  await expect(graph).toContainText("7/4 18:30");

  await setMark(page, 11, "archived");
  await expect(graph).toContainText("Ignored");
});

test("Ignored becomes available with the first ignore and switches to All after the last undo", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = fakeTeachingTerm;
  schoolHandler.respond = fakeAssignmentSchool();
  const login = await page.evaluate(([id, password]) => window.tigerDuck.signInToSchool(id, password, false),
    [fakeStudentId, fakePassword] as const);
  expect(login.ok).toBe(true);
  await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);
  const ignored = assignmentFilter(page, "Ignored");
  await expect(ignored).toHaveCount(0);
  await setMark(page, 11, "archived");
  await ignored.evaluate((button) => (button as HTMLButtonElement).click());
  await expect(ignored).toHaveAttribute("aria-pressed", "true");
  await setMark(page, 11, null);
  await expect(ignored).toHaveCount(0);
  await expect(assignmentFilter(page, "All")).toHaveAttribute("aria-pressed", "true");
  await expect(assignmentTitles(page)).toHaveText(["Graph traversal", "Group network report"]);
});

test("the Home assignment filter stays selected when the student leaves Home and comes back", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = fakeTeachingTerm;
  schoolHandler.respond = fakeAssignmentSchool();
  await signInToSchool(page);
  await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);
  await setMark(page, 11, "archived");
  await assignmentFilter(page, "Ignored").click();

  await page.getByRole("navigation").getByRole("button", { name: "Announcements", exact: true }).click();
  await page.getByRole("navigation").getByRole("button", { name: "Home", exact: true }).click();
  await expect(assignmentFilter(page, "Ignored")).toHaveAttribute("aria-pressed", "true");
  await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);
});

test("a failed course override read leaves the Home list unconfirmed until Retry", async ({
  desktop, page, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = fakeTeachingTerm;
  schoolHandler.respond = fakeAssignmentSchool();
  const directory = desktopProfilePath(testInfo, "feature-cache", "personal", "timetable");
  const file = join(directory, "course-overrides.json");
  await mkdir(directory, { recursive: true });
  await writeFile(file, JSON.stringify({
    data: { owner: accountCacheKey(fakeStudentId), courses: {
      "client:1142:CS100001": { names: {}, ignoreAssignments: true },
    } },
    lastUpdatedAt: new Date().toISOString(),
  }));
  await desktop.evaluate((_electron, file) => {
    const fs = process.getBuiltinModule("node:fs/promises") as typeof import("node:fs/promises");
    const read = fs.readFile;
    fs.readFile = ((path: Parameters<typeof read>[0], ...args: unknown[]) => path === file
      ? Promise.reject(Object.assign(new Error("File is busy"), { code: "EBUSY" }))
      : Reflect.apply(read, fs, [path, ...args])) as typeof read;
    Reflect.set(fs, "restoreCourseOverrideRead", () => { fs.readFile = read; });
  }, file);
  await signInToSchool(page);

  const retry = upcomingAssignments(page).getByRole("alert").getByRole("button", { name: "Retry", exact: true });
  await expect(retry).toBeVisible();
  await expect(assignmentTitles(page)).toHaveCount(0);
  await expect(upcomingAssignments(page).getByText("No incomplete assignments", { exact: true })).toHaveCount(0);

  await desktop.evaluate(() => {
    const fs = process.getBuiltinModule("node:fs/promises")!;
    Reflect.get(fs, "restoreCourseOverrideRead")();
  });
  await retry.click();
  await expect(upcomingAssignments(page).getByText("No incomplete assignments", { exact: true })).toBeVisible();
  await assignmentFilter(page, "Ignored").click();
  await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);
});

test("returning to the window refreshes the Home assignment list at most once a minute", async ({
  page, backendHandler, schoolHandler,
}) => {
  // Several 1.5-second idle windows of real time add up under load.
  test.slow();
  const startTime = Date.parse("2026-07-01T10:00:00Z");
  await pausePageClockAt(page, startTime + 1_000);
  const moodleRequests: { at: number }[] = [];
  let moodle = fakeAssignmentSchool();
  schoolHandler.respond = (request, response) => {
    if (request.url?.startsWith("/webservice/")) moodleRequests.push({ at: Date.now() });
    return moodle(request, response);
  };
  backendHandler.respond = fakeTeachingTerm;
  await signInToSchool(page);
  await assignmentFilter(page, "All").click();
  await expect(assignmentTitles(page)).toHaveText(["Graph traversal", "Group network report"]);
  await quiet(moodleRequests);
  const fetched = moodleRequests.length;

  moodle = fakeAssignmentSchool({ reportTitle: "Revised network report" });
  await page.clock.fastForward(30_000);
  await switchAwayAndBack(page);
  await quiet(moodleRequests);
  expect(moodleRequests).toHaveLength(fetched);
  await expect(assignmentTitles(page)).toHaveText(["Graph traversal", "Group network report"]);

  await page.clock.fastForward(30_000);
  await switchAwayAndBack(page);
  await expect(assignmentTitles(page)).toHaveText(["Graph traversal", "Revised network report"]);
});
