import type { ElectronApplication, Page } from "@playwright/test";
import type { RequestListener } from "node:http";
import { withDesktop } from "./fixtures/electron";
import { assignmentFilter, assignmentTitles, chooseAssignmentMenuEntry } from "./fixtures/home-assignments";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { fakeStudentId, fakeTigerDuckSession } from "./fixtures/school-login";
import { openSettings, signOutButton } from "./fixtures/settings";
import { loginScreen, signInToSchool } from "./fixtures/sign-in";
import { fakeEmptyTigerSync } from "./fixtures/tigersync";
import { fakeTimetable } from "./fixtures/timetable";

test.use({ systemLanguages: ["en-US"] });

const titles = ["Graph traversal", "Group network report"];
const courseKey = "client:1142:CS200001";

function schoolWithAssignments(studentIds = [fakeStudentId]): RequestListener {
  const roster = fakeTimetable("Algorithms", { studentIds, term: "1142", courseNo: "CS100001", extraCourses: [
    { courseNo: "CS200001", courseName: "Networks", node: "T1", room: "TR-101" },
  ] });
  const moodle = fakeAssignmentSchool({ reportSubmitted: false });
  return (req, res) => req.url?.startsWith("/webservice/") ? moodle(req, res) : roster(req, res);
}

function assignmentServer({ keyOnly = false } = {}) {
  const fallback = fakeEmptyTigerSync({}, fakeTeachingTerm);
  const phone = {
    revision: 1, course: false, mark: "none", addCourse: false, rejectCourse: false,
    legacy: false, incompleteReads: 0, covered: true, dated: true, networksId: 200,
  };
  const writes: { path: string; body: unknown }[] = [];
  const preferences: unknown[] = [];
  const respond: RequestListener = async (req, res) => {
    const path = decodeURIComponent(new URL(req.url!, "http://localhost").pathname);
    const reply = (value: unknown) => res.end(JSON.stringify(value));
    if (path === "/v4/sync/revision") return reply({ revision: phone.revision });
    if (path === "/v4/sync") {
      res.writeHead(409);
      return reply({ error: "sync_revision_expired" });
    }
    if (path === "/v4/sync/full" && phone.legacy) phone.incompleteReads++;
    if (path === "/v4/sync/full") return reply({
      current_revision: phone.revision, assignments: [],
      courses: phone.covered ? [
        {
          id: 100, semester: "1142", course_no: "CS100001", course_key: "client:1142:CS100001",
          course_name: "Algorithms", schedule_json: { 1: ["1"] },
        },
        { id: phone.networksId, semester: "1142", course_no: "CS200001", course_name: "Networks", schedule_json: { 2: ["1"] } },
        ...phone.addCourse ? [{
          semester: "1142", course_no: "CS300001", course_key: "client:1142:CS300001", course_name: "Phone course", schedule_json: { 3: ["3"] },
        }] : [],
      ] : [],
      course_overrides: [{
        ...(keyOnly ? {} : { semester: "1142", course_no: "CS200001" }),
        course_key: courseKey,
        ignore_assignments: phone.legacy ? undefined : phone.course,
        ignore_assignments_updated_at: !phone.legacy && phone.dated ? "2026-10-01T00:00:00Z" : undefined,
      }],
      assignment_overrides: [{ moodle_assignment_id: 11, local_status: phone.mark }],
    });
    if (req.method !== "PATCH" || (!path.endsWith("/override") && !path.endsWith("/preferences"))) {
      return fallback(req, res);
    }
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    if (path.endsWith("/preferences")) {
      preferences.push(body);
      return reply(body);
    }
    writes.push({ path, body });
    if (path === "/v4/sync/assignments/11/override") {
      phone.revision++;
      phone.mark = body.local_status;
      return reply({ local_status: phone.mark, applied: true });
    }
    if (phone.rejectCourse) {
      res.writeHead(503);
      return reply({ error: "try_again" });
    }
    phone.revision++;
    phone.course = body.ignore_assignments;
    return reply({ ignore_assignments: phone.course, applied: ["ignore_assignments"] });
  };
  return { phone, writes, preferences, respond };
}

async function sync(page: Page) {
  // Join any pass already in progress, then observe a fresh one.
  await page.evaluate(() => window.tigerDuck.requestTigerSync(true));
  await page.evaluate(() => window.tigerDuck.requestTigerSync(true));
}

async function ignoreCourse(page: Page) {
  const nav = page.getByRole("navigation");
  await nav.getByRole("button", { name: "Class table" }).click();
  const course = page.getByRole("button", { name: /^Networks/ }).first();
  await course.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Ignore assignments" }).click();
  await expect(course.getByRole("img", { name: "Assignments ignored" })).toBeVisible();
  await nav.getByRole("button", { name: "Home", exact: true }).click();
}

test("pausing the class table hides Assignments and suspends both kinds of ignore", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = schoolWithAssignments();
  const { respond, phone, writes, preferences } = assignmentServer();
  backendHandler.respond = respond;
  await signInToSchool(page);
  await expect(assignmentTitles(page)).toHaveText(titles);
  await sync(page);
  const settings = await openSettings(desktop, page, "tigersync");
  const table = settings.getByRole("switch", { name: /^(All courses|Class table)$/ });
  const assignments = settings.getByRole("switch", { name: "Assignments" });
  await expect(assignments).toBeChecked();
  await table.click();
  await expect.poll(() => preferences.at(-1)).toMatchObject({ sync_courses: false });
  await expect.soft(assignments).toBeHidden();
  expect.soft(preferences.at(-1)).toMatchObject({ sync_assignments: false });
  phone.course = true;
  phone.mark = "archived";
  phone.revision++;
  await sync(page);
  await expect(assignmentTitles(page)).toHaveText(titles);
  await chooseAssignmentMenuEntry(page, titles[0], "Ignore");
  await ignoreCourse(page);
  await assignmentFilter(page, "Ignored").click();
  await expect(assignmentTitles(page)).toHaveText(titles);
  await sync(page);
  expect(writes).toEqual([]);
  await table.click();
  await expect(assignments).toBeChecked();
  await sync(page);
  await expect(settings.getByRole("alertdialog")).toHaveCount(0);
  await expect(assignmentTitles(page)).toHaveText(titles);
});

test("pausing Assignments keeps both ignores local while the class table still updates", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = schoolWithAssignments();
  const { respond, phone, writes, preferences } = assignmentServer();
  backendHandler.respond = respond;
  await signInToSchool(page);
  await expect(assignmentTitles(page)).toHaveText(titles);
  await sync(page);
  const settings = await openSettings(desktop, page, "tigersync");
  const assignments = settings.getByRole("switch", { name: "Assignments" });
  await assignments.click();
  await expect.poll(() => preferences.at(-1)).toMatchObject({ sync_courses: true, sync_assignments: false });
  phone.course = true;
  phone.mark = "archived";
  phone.revision++;
  await sync(page);
  await expect(assignmentTitles(page)).toHaveText(titles);
  await chooseAssignmentMenuEntry(page, titles[0], "Ignore");
  await ignoreCourse(page);
  await sync(page);
  expect.soft(writes).toEqual([]);
  await assignmentFilter(page, "Ignored").click();
  await expect(assignmentTitles(page)).toHaveText(titles);
  phone.addCourse = true;
  phone.course = false;
  phone.mark = "none";
  phone.revision++;
  await sync(page);
  await page.getByRole("navigation").getByRole("button", { name: "Class table" }).click();
  await expect(page.getByRole("button", { name: /^Phone course/ }).first()).toBeVisible();
  await page.getByRole("navigation").getByRole("button", { name: "Home", exact: true }).click();
  await assignmentFilter(page, "Ignored").click();
  await expect(assignmentTitles(page)).toHaveText(titles);
  expect(writes).toEqual([]);
});

test("a missing course ignore holds the comparison until a dated clear arrives at the same revision", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = schoolWithAssignments();
  const { respond, phone, writes, preferences } = assignmentServer();
  backendHandler.respond = respond;
  await signInToSchool(page);
  await expect(assignmentTitles(page)).toHaveText(titles);
  await sync(page);
  const settings = await openSettings(desktop, page, "tigersync");
  const assignments = settings.getByRole("switch", { name: "Assignments" });
  await assignments.click();
  await expect.poll(() => preferences.at(-1)).toMatchObject({ sync_assignments: false });
  await ignoreCourse(page);
  await sync(page);
  expect(writes).toEqual([]);
  phone.legacy = true;
  phone.revision++;
  await assignments.click();
  await expect(assignments).toBeChecked();
  await sync(page);
  expect(phone.incompleteReads).toBeGreaterThanOrEqual(2);
  expect(writes).toEqual([]);
  await expect(settings.getByRole("alertdialog")).toHaveCount(0);
  await expect(assignmentTitles(page)).toHaveText([titles[0]]);

  phone.legacy = false;
  await sync(page);
  const conflict = settings.getByRole("alertdialog", { name: "Sync Conflict" });
  await expect(conflict).toBeVisible();
  expect(writes).toEqual([]);
  await conflict.getByRole("button", { name: "Use Local" }).click();
  await expect.poll(() => phone.course).toBe(true);
  await sync(page);
  await expect(conflict).toBeHidden();
  await expect(assignmentTitles(page)).toHaveText([titles[0]]);
  expect(writes).toEqual([{ path: "/v4/sync/courses/" + courseKey + "/override",
    body: { ignore_assignments: true, age_ms: expect.any(Number) } }]);
});

test("a legacy course pull holds course edits while ordinary assignment marks still sync", async ({
  page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = schoolWithAssignments();
  const { respond, phone, writes } = assignmentServer();
  phone.legacy = true;
  backendHandler.respond = respond;
  await signInToSchool(page);
  await expect(assignmentTitles(page)).toHaveText(titles);
  await ignoreCourse(page);
  await sync(page);
  expect(writes).toEqual([]);
  await chooseAssignmentMenuEntry(page, titles[0], "Ignore");
  await sync(page);
  expect(phone.mark).toBe("archived");
  expect(writes).toHaveLength(1);
  await sync(page);
  expect(phone.incompleteReads).toBeGreaterThanOrEqual(2);
  phone.legacy = false;
  await sync(page);
  await sync(page);
  expect(writes.slice(1)).toEqual([{ path: "/v4/sync/courses/" + courseKey + "/override",
    body: { ignore_assignments: true, age_ms: expect.any(Number) } }]);
  await assignmentFilter(page, "Ignored").click();
  await expect(assignmentTitles(page)).toHaveText(titles);
});

async function pauseAfterSyncedIgnore(desktop: ElectronApplication, page: Page, preferences: unknown[]) {
  await signInToSchool(page);
  await sync(page);
  await expect(assignmentTitles(page)).toHaveText([titles[0]]);
  const settings = await openSettings(desktop, page, "tigersync");
  const assignments = settings.getByRole("switch", { name: "Assignments" });
  await assignments.click();
  await expect.poll(() => preferences.at(-1)).toMatchObject({ sync_assignments: false });
  return { settings, assignments };
}

test("an uncovered semester leaves local ignores alone on resume and later pulls", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = schoolWithAssignments();
  const { respond, phone, writes, preferences } = assignmentServer();
  phone.course = true;
  backendHandler.respond = respond;
  const { settings, assignments } = await pauseAfterSyncedIgnore(desktop, page, preferences);
  phone.covered = false;
  phone.course = false;
  phone.dated = false;
  phone.revision++;
  await assignments.click();
  await expect(assignments).toBeChecked();
  await sync(page);
  await expect(settings.getByRole("alertdialog")).toHaveCount(0);
  await expect(assignmentTitles(page)).toHaveText([titles[0]]);
  phone.dated = true;
  phone.revision++;
  await sync(page);
  await expect(assignmentTitles(page)).toHaveText([titles[0]]);
  phone.covered = true;
  phone.revision++;
  await sync(page);
  await expect(assignmentTitles(page)).toHaveText(titles);
  expect(writes).toEqual([]);
});

test("a listed course with no server decision keeps and resends its ignore on resume and later pulls", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = schoolWithAssignments();
  const { respond, phone, writes, preferences } = assignmentServer();
  phone.course = true;
  backendHandler.respond = respond;
  const { settings, assignments } = await pauseAfterSyncedIgnore(desktop, page, preferences);
  const resend = { path: "/v4/sync/courses/" + courseKey + "/override",
    body: { ignore_assignments: true, age_ms: expect.any(Number) } };
  for (const resume of [true, false]) {
    phone.course = false;
    phone.dated = false;
    phone.revision++;
    if (resume) {
      await assignments.click();
      await expect(assignments).toBeChecked();
    }
    await sync(page);
    await expect(settings.getByRole("alertdialog")).toHaveCount(0);
    await expect(assignmentTitles(page)).toHaveText([titles[0]]);
    await sync(page);
    expect(writes).toEqual(resume ? [resend] : [resend, resend]);
  }
});

test("a re-added course beside an unchanged course takes its new setting after a choice", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = schoolWithAssignments();
  const { respond, phone, writes, preferences } = assignmentServer();
  phone.course = true;
  backendHandler.respond = respond;
  const { settings, assignments } = await pauseAfterSyncedIgnore(desktop, page, preferences);
  phone.networksId++;
  phone.course = false;
  phone.dated = false;
  phone.revision++;
  await sync(page);
  await assignments.click();
  await expect(assignments).toBeChecked();
  await sync(page);
  await expect(settings.getByRole("alertdialog", { name: "Sync Conflict" })).toBeVisible();
  expect(writes).toEqual([]);
  await settings.getByRole("alertdialog").getByRole("button", { name: "Use Server" }).click();
  await sync(page);
  await expect(assignmentTitles(page)).toHaveText(titles);
  expect(writes).toEqual([]);
});

test("a course-only difference survives relaunch and closing Settings until Use Server", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  schoolHandler.respond = schoolWithAssignments();
  const { respond, writes } = assignmentServer();
  backendHandler.respond = respond;
  const options = { ...desktopOptions, testKeystore: "available" as const };
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await signInToSchool(page);
    await expect(assignmentTitles(page)).toHaveText(titles);
    await sync(page);
    const settings = await openSettings(desktop, page, "tigersync");
    const assignments = settings.getByRole("switch", { name: "Assignments" });
    await assignments.click();
    await expect(assignments).not.toBeChecked();
    await settings.getByRole("switch", { name: /^(All courses|Class table)$/ }).click();
    await expect(assignments).toBeHidden();
    await ignoreCourse(page);
    await expect(assignmentTitles(page)).toHaveText([titles[0]]);
  }, testInfo, options);

  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await expect(assignmentTitles(page)).toHaveText([titles[0]]);
    const settings = await openSettings(desktop, page, "tigersync");
    const assignments = settings.getByRole("switch", { name: "Assignments" });
    await settings.getByRole("switch", { name: /^(All courses|Class table)$/ }).click();
    await expect(assignments).toBeVisible();
    await expect(assignments).not.toBeChecked();
    await sync(page);
    expect(writes).toEqual([]);
    await assignments.click();
    const conflict = settings.getByRole("alertdialog", { name: "Sync Conflict" });
    await expect(conflict).toHaveAccessibleDescription(
      "Sync was re-enabled and your local data differs from the server: Assignment status: different on server",
    );
    await settings.close();
    await sync(page);
    expect(writes).toEqual([]);
    await expect(assignmentTitles(page)).toHaveText([titles[0]]);
    const reopened = await openSettings(desktop, page, "tigersync");
    await reopened.getByRole("button", { name: "Use Server" }).click();
    await expect(assignmentTitles(page)).toHaveText(titles);
    await sync(page);
    await expect(reopened.getByRole("alertdialog")).toHaveCount(0);
    await expect(assignmentTitles(page)).toHaveText(titles);
    expect(writes).toEqual([]);
  }, testInfo, options);
});

test("Use Local after pausing TigerSync retries only the failed course clear", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = schoolWithAssignments();
  const { respond, phone, writes, preferences } = assignmentServer();
  backendHandler.respond = respond;
  await signInToSchool(page);
  await expect(assignmentTitles(page)).toHaveText(titles);
  await sync(page);
  const settings = await openSettings(desktop, page, "tigersync");
  const master = settings.getByRole("switch", { name: "Sync course information" });
  await master.click();
  await expect.poll(() => preferences.at(-1)).toMatchObject({ cloud_sync_enabled: false });
  phone.mark = "archived";
  phone.course = true;
  phone.revision++;
  await sync(page);
  await expect(assignmentTitles(page)).toHaveText(titles);
  await chooseAssignmentMenuEntry(page, titles[0], "Ignore");
  await expect(assignmentTitles(page)).toHaveText([titles[1]]);
  await sync(page);
  expect(writes).toEqual([]);
  phone.mark = "none";
  phone.revision++;
  await master.click();
  const conflict = settings.getByRole("alertdialog", { name: "Sync Conflict" });
  await expect(conflict).toHaveAccessibleDescription(
    "Sync was re-enabled and your local data differs from the server: Assignment status: different on server",
  );
  await sync(page);
  expect(writes).toEqual([]);
  await expect(assignmentTitles(page)).toHaveText([titles[1]]);
  phone.rejectCourse = true;
  await conflict.getByRole("button", { name: "Use Local" }).click();
  const mark = { path: "/v4/sync/assignments/11/override", body: { local_status: "archived", age_ms: expect.any(Number) } };
  const clear = { path: "/v4/sync/courses/" + courseKey + "/override",
    body: { ignore_assignments: false, age_ms: expect.any(Number) } };
  await expect.poll(() => writes).toEqual(expect.arrayContaining([mark, clear]));
  await sync(page);
  expect(writes.filter(write => write.path === clear.path).length).toBeGreaterThanOrEqual(2);
  await expect(assignmentTitles(page)).toHaveText([titles[1]]);
  const attempts = writes.length;
  phone.rejectCourse = false;
  await sync(page);
  expect(phone).toMatchObject({ mark: "archived", course: false });
  await sync(page);
  expect(writes.slice(attempts)).toEqual([clear]);
  expect(writes.filter(write => write.path === mark.path)).toEqual([mark]);
  await expect(conflict).toBeHidden();
  await expect(assignmentTitles(page)).toHaveText([titles[1]]);
});

test("a second student does not inherit a paused switch or either queued ignore", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  const other = "OTHER-STUDENT";
  schoolHandler.respond = schoolWithAssignments([fakeStudentId, other]);
  const { respond, writes, preferences } = assignmentServer();
  backendHandler.respond = respond;
  await signInToSchool(page);
  await expect(assignmentTitles(page)).toHaveText(titles);
  const settings = await openSettings(desktop, page, "tigersync");
  await settings.getByRole("switch", { name: "Assignments" }).click();
  await expect.poll(() => preferences.at(-1)).toMatchObject({ sync_assignments: false });
  await chooseAssignmentMenuEntry(page, titles[0], "Ignore");
  await ignoreCourse(page);
  await assignmentFilter(page, "Ignored").click();
  await expect(assignmentTitles(page)).toHaveText(titles);
  await sync(page);
  expect(writes).toEqual([]);

  await (await signOutButton(desktop, page)).click();
  const alert = settings.getByRole("alertdialog", { name: "Sign out" });
  await alert.getByRole("button", { name: "Sign out" }).click();
  await expect(settings.getByText("Not signed in", { exact: true })).toBeVisible();
  backendHandler.respond = (req, res) => {
    if (req.url !== "/v4/auth/login") return respond(req, res);
    req.resume();
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
      ...fakeTigerDuckSession, user: { ...fakeTigerDuckSession.user, id: "other-user", student_id: other },
    }));
  };
  await (await loginScreen(page)).getByRole("switch", { name: "Enable TigerSync" }).check();
  await signInToSchool(page, { studentId: other });
  await assignmentFilter(page, "Incomplete").click();
  await expect(assignmentTitles(page)).toHaveText(titles);
  await expect.poll(() => preferences.at(-1)).toMatchObject({ cloud_sync_enabled: true, sync_assignments: true });
  await sync(page);
  await openSettings(desktop, page, "tigersync");
  await expect(settings.getByRole("switch", { name: "Assignments" })).toBeChecked();
  await expect(settings.getByRole("alertdialog")).toHaveCount(0);
  expect(writes).toEqual([]);
});

test("Use Server for an individual difference also resolves the listed undated course", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = schoolWithAssignments();
  const { respond, phone, writes, preferences } = assignmentServer();
  phone.course = true;
  backendHandler.respond = respond;
  const { settings, assignments } = await pauseAfterSyncedIgnore(desktop, page, preferences);
  await expect(assignmentTitles(page)).toHaveText([titles[0]]);
  expect(writes).toEqual([]);
  phone.mark = "archived";
  phone.course = false;
  phone.dated = false;
  phone.revision++;
  await assignments.click();
  await expect(assignments).toBeChecked();
  await sync(page);
  const conflict = settings.getByRole("alertdialog", { name: "Sync Conflict" });
  await expect(conflict).toBeVisible();
  expect(writes).toEqual([]);
  await conflict.getByRole("button", { name: "Use Server" }).click();
  await sync(page);
  await expect(conflict).toHaveCount(0);
  expect.soft(writes, "no PATCH on the pass applying Use Server").toEqual([]);
  await expect.soft(assignmentTitles(page)).toHaveText([titles[1]]);
  await sync(page);
  expect.soft(writes, "no course PATCH after Use Server").toEqual([]);
  await expect(assignmentTitles(page)).toHaveText([titles[1]]);
});

test("Use Server for an individual difference clears a course ignore outside the server roster", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  schoolHandler.respond = schoolWithAssignments();
  const { respond, phone, writes, preferences } = assignmentServer({ keyOnly: true });
  phone.course = true;
  backendHandler.respond = respond;
  const options = { ...desktopOptions, testKeystore: "available" as const };

  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    const { settings, assignments } = await pauseAfterSyncedIgnore(desktop, page, preferences);
    phone.mark = "archived";
    phone.course = false;
    phone.dated = false;
    phone.covered = false;
    phone.revision++;
    await assignments.click();
    const conflict = settings.getByRole("alertdialog", { name: "Sync Conflict" });
    await expect(conflict).toBeVisible();
    await expect(assignmentTitles(page)).toHaveText([titles[0]]);
    expect(writes).toEqual([]);
    await conflict.getByRole("button", { name: "Use Server" }).click();
    await sync(page);
    await expect(conflict).toHaveCount(0);
    await expect(assignmentTitles(page)).toHaveText([titles[1]]);
    expect(writes).toEqual([]);
    await sync(page);
    expect(writes).toEqual([]);
  }, testInfo, options);

  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await expect(assignmentTitles(page)).toHaveText([titles[1]]);
    await sync(page);
    await expect(assignmentTitles(page)).toHaveText([titles[1]]);
    expect(writes).toEqual([]);
    if (process.env.TIGERDUCK_ASSIGNMENT_SYNC_CAPTURE) {
      await page.screenshot({ path: process.env.TIGERDUCK_ASSIGNMENT_SYNC_CAPTURE, animations: "disabled" });
    }
  }, testInfo, options);
});
