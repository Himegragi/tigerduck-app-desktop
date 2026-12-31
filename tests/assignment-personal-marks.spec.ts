import type { Page } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { accountCacheKey } from "../src/main/account-cache-key";
import { IPC_CHANNELS } from "../src/shared/desktop-api";
import { desktopProfilePath, withDesktop } from "./fixtures/electron";
import {
  assignmentFilter, assignmentRow, assignmentTitles, chooseAssignmentMenuEntry, expectAssignmentMenu, revisitHome,
  upcomingAssignments,
} from "./fixtures/home-assignments";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { fakePassword, fakeSchoolLogin, fakeStudentId, fakeTigerDuckSession, withFakeTigerDuckLogin } from "./fixtures/school-login";
import { openSettings, signOutButton } from "./fixtures/settings";
import { signInToSchool } from "./fixtures/sign-in";
import { fakeEmptyTigerSync } from "./fixtures/tigersync";
import { signInWithTigerSyncOff } from "./fixtures/tigersync-marks";

// The personal-mark store and its TigerSync exchange, driven from Home's assignment list.

test.use({ systemLanguages: ["en-US"] });

const unmarked = ["Open in Moodle", "Ignore"];
const ignored = ["Open in Moodle", "Undo ignore"];
const openOnly = ["Open in Moodle"];

async function signInAndShowAll(page: Page) {
  await signInToSchool(page);
  await assignmentFilter(page, "All").click();
}

test("legacy marks survive failed replacements with sync off and migrate once across offline launches", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  schoolHandler.respond = fakeAssignmentSchool({ reportSubmitted: false });
  backendHandler.respond = fakeTeachingTerm;
  const options = { ...desktopOptions, testKeystore: "available" as const };
  const directory = desktopProfilePath(testInfo, "feature-cache", "personal", "assignment-marks");
  const file = join(directory, "marks.json");
  const owner = accountCacheKey(fakeStudentId);
  const other = accountCacheKey("SECOND-STUDENT");
  const original = JSON.stringify({
    data: { [owner]: { 11: "locally_completed", 15: "archived" }, [other]: { 31: "locally_completed" } },
    lastUpdatedAt: "2025-09-05T00:00:00Z",
  });
  await mkdir(directory, { recursive: true });
  await writeFile(file, original);
  const checkLists = async (page: Page) => {
    await expect(assignmentTitles(page)).toHaveText(["Group network report"]);
    await assignmentFilter(page, "Ignored").click();
    await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);
    await expectAssignmentMenu(page, "Graph traversal", ignored);
  };

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await desktop.evaluate(({ app }, file) => {
      const fs = process.getBuiltinModule("node:fs/promises") as typeof import("node:fs/promises");
      const rename = fs.rename;
      let failures = 0;
      Reflect.set(app, "failedReplacements", () => failures);
      fs.rename = async (from, to) => {
        if (to !== file) return rename(from, to);
        failures++;
        throw Object.assign(new Error("Disk full"), { code: "ENOSPC" });
      };
    }, file);
    await signInWithTigerSyncOff(page);
    await checkLists(page);
    await revisitHome(page);
    await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);
    expect(await desktop.evaluate(({ app }) => Reflect.get(app, "failedReplacements")())).toBeGreaterThanOrEqual(2);
    expect(await readFile(file, "utf8")).toBe(original);
  }, testInfo, options);

  backendHandler.respond = schoolHandler.respond = (request) => request.destroy();
  await withDesktop(async (desktop) => checkLists(await desktop.firstWindow()), testInfo, options);
  const converted = await readFile(file, "utf8");
  expect(JSON.parse(converted).data).toEqual({
    [owner]: { marks: { 11: "archived", 15: "archived" }, pending: {} },
    [other]: { 31: "locally_completed" },
  });
  await withDesktop(async (desktop) => checkLists(await desktop.firstWindow()), testInfo, options);
  expect(await readFile(file, "utf8")).toBe(converted);
});

test("queued legacy choices keep their ages and revision, accept newer phone replies and upload only once", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  const directory = desktopProfilePath(testInfo, "feature-cache", "personal", "assignment-marks");
  const file = join(directory, "marks.json");
  const owner = accountCacheKey(fakeStudentId);
  const other = accountCacheKey("SECOND-STUDENT");
  const now = Date.UTC(2026, 2, 2);
  const saved = {
    marks: { 11: "locally_completed", 15: "archived" },
    pending: {
      11: { mark: "locally_completed", editedAt: "2026-03-01T23:59:00.000Z" },
      31: { mark: null, editedAt: "2026-03-01T23:59:30.000Z" },
    },
    revision: 7,
  };
  const untouched = { marks: {}, pending: { 51: saved.pending[11] }, revision: 9 };
  await mkdir(directory, { recursive: true });
  await writeFile(file, JSON.stringify({
    data: { [owner]: saved, [other]: untouched }, lastUpdatedAt: new Date(now).toISOString(),
  }));
  const patches: unknown[] = [];
  const pulls: string[] = [];
  const backend = fakeEmptyTigerSync({}, fakeTeachingTerm);
  schoolHandler.respond = fakeAssignmentSchool({ reportSubmitted: false });
  backendHandler.respond = async (request, response) => {
    const { pathname, searchParams } = new URL(request.url!, "http://localhost");
    const reply = (body: unknown) => response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
    if (pathname === "/v4/sync/revision") return reply({ revision: 8 });
    if (pathname === "/v4/sync") {
      pulls.push(searchParams.get("since_revision")!);
      return reply({ returned_until_revision: 8, has_more: false, changes: [] });
    }
    if (pathname === "/v4/sync/full") return reply({
      current_revision: 8, courses: [], course_overrides: [], assignments: [], assignment_overrides: [],
    });
    const match = pathname.match(/^\/v4\/sync\/assignments\/(\d+)\/override$/);
    if (!match) return backend(request, response);
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    patches.push({ id: Number(match[1]), ...JSON.parse(Buffer.concat(chunks).toString()) });
    return reply({ applied: false, local_status: match[1] === "11" ? "none" : "locally_completed" });
  };
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await page.waitForLoadState();
    const login = await page.evaluate(([id, password]) => window.tigerDuck.signInToSchool(id, password, true),
      [fakeStudentId, fakePassword] as const);
    expect(login.ok).toBe(true);
    await page.evaluate(() => window.tigerDuck.requestTigerSync(true));
    expect(pulls).toEqual(["7"]);
    expect(patches).toEqual([
      { id: 11, local_status: "archived", age_ms: 60_000 },
      { id: 31, local_status: "none", age_ms: 30_000 },
    ]);
    await page.evaluate(() => window.tigerDuck.requestTigerSync(true));
    expect(patches).toHaveLength(2);
    expect(await page.evaluate(() => window.tigerDuck.getAssignmentPersonalMarks())).toEqual({ 15: "archived", 31: "archived" });
    expect(JSON.parse(await readFile(file, "utf8")).data).toEqual({
      [owner]: { marks: { 15: "archived", 31: "archived" }, pending: {}, revision: 8 },
      [other]: untouched,
    });

    // Switching students performs the normal sign-out. Neither the old marks nor
    // an edit from the previous profile may appear in the new session.
    const second = "SECOND-STUDENT";
    const loginSchool = fakeSchoolLogin({ studentIds: [second] });
    const moodle = fakeAssignmentSchool({ reportSubmitted: false });
    schoolHandler.respond = (req, res) => req.url?.startsWith("/webservice/") ? moodle(req, res) : loginSchool(req, res);
    const firstBackend = backendHandler.respond;
    backendHandler.respond = (req, res) => {
      if (req.url !== "/v4/auth/login") return firstBackend(req, res);
      req.resume();
      return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
        ...fakeTigerDuckSession, user: { ...fakeTigerDuckSession.user, student_id: second },
      }));
    };
    const next = await page.evaluate(([id, password]) => window.tigerDuck.signInToSchool(id, password, false),
      [second, fakePassword] as const);
    expect(next).toMatchObject({ ok: true, studentId: second });
    expect(await page.evaluate(() => window.tigerDuck.getAssignmentPersonalMarks())).toEqual({});
    expect(patches).toHaveLength(2);
  }, testInfo, { ...desktopOptions, mainClockStartsAt: now });
});

test("pre-sync ignores stay local through unrelated pulls until another device explicitly clears them", async ({
  page, schoolHandler, backendHandler,
}, testInfo) => {
  const directory = desktopProfilePath(testInfo, "feature-cache", "personal", "assignment-marks");
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, "marks.json"), JSON.stringify({
    data: { [accountCacheKey(fakeStudentId)]: { 11: "locally_completed", 31: "archived" } },
    lastUpdatedAt: "2025-09-05T00:00:00Z",
  }));
  schoolHandler.respond = fakeAssignmentSchool({ reportSubmitted: false });
  const backend = fakeEmptyTigerSync({}, fakeTeachingTerm);
  let revision = 1;
  const writes: string[] = [];
  backendHandler.respond = (request, response) => {
    const { pathname } = new URL(request.url!, "http://localhost");
    const reply = (body: unknown) => response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
    if (pathname === "/v4/sync/revision") return reply({ revision });
    if (pathname === "/v4/sync") return response.writeHead(409, { "content-type": "application/json" })
      .end(JSON.stringify({ error: "sync_revision_expired" }));
    if (pathname === "/v4/sync/full") return reply({
      current_revision: revision, courses: [], course_overrides: [], assignments: [],
      assignment_overrides: revision === 1 ? [] : [
        { moodle_assignment_id: 15, local_status: "ignored" },
        ...revision === 3 ? [
          { moodle_assignment_id: 11, local_status: "none", local_status_hlc: 9 },
          { moodle_assignment_id: 11, local_status: "locally_completed", local_status_hlc: 4 },
        ] : [],
      ],
    });
    if (pathname.startsWith("/v4/sync/assignments/")) {
      writes.push(pathname);
      return reply({ applied: true, local_status: "archived" });
    }
    return backend(request, response);
  };
  const sync = () => page.evaluate(async () => {
    // Join any pass already in flight (including Home's refresh), then pull this revision.
    await window.tigerDuck.requestTigerSync(true);
    await window.tigerDuck.requestTigerSync(true);
    return window.tigerDuck.getAssignmentPersonalMarks();
  });
  const login = await page.evaluate(([id, password]) => window.tigerDuck.signInToSchool(id, password, true),
    [fakeStudentId, fakePassword] as const);
  expect(login.ok).toBe(true);
  expect(await sync()).toEqual({ 11: "archived", 31: "archived" });
  expect(writes).toEqual([]);
  revision++;
  expect(await sync()).toEqual({ 11: "archived", 15: "archived", 31: "archived" });
  revision++;
  expect(await sync()).toEqual({ 15: "archived", 31: "archived" });
  expect(writes).toEqual([]);
});

test("enabling sync for pre-sync marks asks about real differences even before the first revision", async ({
  page, schoolHandler, backendHandler,
}, testInfo) => {
  const directory = desktopProfilePath(testInfo, "feature-cache", "personal", "assignment-marks");
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, "marks.json"), JSON.stringify({
    data: { [accountCacheKey(fakeStudentId)]: { 11: "locally_completed" } },
    lastUpdatedAt: "2025-09-05T00:00:00Z",
  }));
  schoolHandler.respond = fakeAssignmentSchool();
  backendHandler.respond = fakeEmptyTigerSync({}, fakeTeachingTerm);
  const login = await page.evaluate(([id, password]) => window.tigerDuck.signInToSchool(id, password, false),
    [fakeStudentId, fakePassword] as const);
  expect(login.ok).toBe(true);
  expect(await page.evaluate(() => window.tigerDuck.getAssignmentPersonalMarks())).toEqual({ 11: "archived" });
  await page.evaluate(async () => {
    await window.tigerDuck.setTigerSyncPreferences({ cloud_sync_enabled: true });
    await window.tigerDuck.requestTigerSync(true);
    await window.tigerDuck.requestTigerSync(true);
  });
  expect(await page.evaluate(() => window.tigerDuck.getTigerSyncConflict()))
    .toMatchObject({ categories: ["sync_assignments"] });
  await page.evaluate(async () => {
    await window.tigerDuck.resolveTigerSyncConflict(false);
    await window.tigerDuck.requestTigerSync(true);
  });
  expect(await page.evaluate(() => window.tigerDuck.getAssignmentPersonalMarks())).toEqual({});
});

test("TigerSync exchanges personal marks and leaves formal Moodle status intact", async ({
  page, backendHandler, schoolHandler,
}) => {
  schoolHandler.respond = fakeAssignmentSchool();
  let uploaded: unknown;
  let phoneMark = "ignored";
  let phoneAssignmentId = 31;
  let rejectEdit = false;
  let revision = 1;
  let sent: unknown;
  backendHandler.respond = withFakeTigerDuckLogin(async (request, response) => {
    const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    const reply = (status: number, body: unknown) =>
      response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    if (path.endsWith("/preferences")) return reply(200, {});
    if (path === "/v4/sync/revision") return reply(200, { revision });
    if (path === "/v4/sync") return reply(200, {
      returned_until_revision: revision,
      has_more: false,
      changes: [{ entity_type: "assignment_override", operation: "upsert", payload: { fields: ["local_status"] } }],
    });
    if (path === "/v4/sync/full") return reply(200, {
      current_revision: revision,
      courses: [],
      course_overrides: [],
      assignments: [{ id: 401, moodle_assignment_id: phoneAssignmentId }],
      assignment_overrides: [{ user_assignment_id: 401, local_status: phoneMark }],
    });
    if (path === "/v4/sync/assignments/11/override" && !uploaded) {
      return reply(404, { error: "assignment_not_found" });
    }
    if (path !== "/v4/sync/assignments/upload" && path !== "/v4/sync/assignments/11/override") {
      return fakeTeachingTerm(request, response);
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown>;
    if (path.endsWith("/upload")) {
      uploaded = body.assignments;
      return reply(200, { upserted: 1 });
    }
    sent = body;
    if (rejectEdit) return reply(200, { local_status: "none", applied: false, local_status_hlc: 200 });
    return reply(200, { local_status: body.local_status, applied: true, local_status_hlc: 100 });
  });
  await signInAndShowAll(page);

  // The phone's mark on submitted work changes nothing: submitted work takes no personal marks.
  await expect(assignmentRow(page, "Group network report").getByText("Submitted", { exact: true })).toBeVisible();
  await expectAssignmentMenu(page, "Group network report", openOnly);
  await expectAssignmentMenu(page, "Graph traversal", unmarked);

  await chooseAssignmentMenuEntry(page, "Graph traversal", "Ignore");
  await expect.poll(() => sent).toEqual({ local_status: "archived", age_ms: expect.any(Number) });
  expect(uploaded).toEqual([expect.objectContaining({
    moodle_assignment_id: 11,
    title: "Graph traversal",
    moodle_url: "https://moodle2.ntust.edu.tw/mod/assign/view.php?id=1011",
    is_submitted: false,
  })]);
  await expect(assignmentRow(page, "Graph traversal").getByText("Ignored", { exact: true })).toBeVisible();
  await expect(assignmentRow(page, "Group network report").getByText("Submitted", { exact: true })).toBeVisible();
  await assignmentFilter(page, "Incomplete").click();
  await expect(upcomingAssignments(page).getByText("No incomplete assignments", { exact: true })).toBeVisible();
  await assignmentFilter(page, "All").click();

  await chooseAssignmentMenuEntry(page, "Graph traversal", "Undo ignore");
  await expect.poll(() => sent).toEqual({ local_status: "none", age_ms: expect.any(Number) });
  await expectAssignmentMenu(page, "Graph traversal", unmarked);

  // The server keeps a newer mark from another device instead of this edit.
  rejectEdit = true;
  await chooseAssignmentMenuEntry(page, "Graph traversal", "Ignore");
  await page.evaluate(() => window.tigerDuck.requestTigerSync(true));
  await expectAssignmentMenu(page, "Graph traversal", unmarked);

  phoneMark = "locally_completed";
  phoneAssignmentId = 11;
  revision++;
  await revisitHome(page);
  await assignmentFilter(page, "Ignored").click();
  await expectAssignmentMenu(page, "Graph traversal", ignored);
  await expect(page.getByRole("alertdialog", { name: "Sync conflict" })).toBeHidden();
});

for (const keepLocal of [false, true]) {
  test(`assignment sync stays off until re-enabled and applies ${keepLocal ? "Use local" : "Use server"}`, async ({
    desktop, page, backendHandler, schoolHandler,
  }) => {
    schoolHandler.respond = fakeAssignmentSchool({ reportSubmitted: false });
    let revision = 1;
    const phoneMarks = new Map([[11, "archived"]]);
    const patches: Array<{ id: number; mark: string }> = [];
    let reported: unknown;
    backendHandler.respond = withFakeTigerDuckLogin(async (request, response) => {
      const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
      const reply = (status: number, body: unknown) =>
        response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
      if (path === "/v4/sync/revision") return reply(200, { revision });
      if (path === "/v4/sync") return reply(409, { error: "sync_revision_expired" });
      if (path === "/v4/sync/full") return reply(200, {
        current_revision: revision,
        courses: [],
        course_overrides: [],
        assignments: [],
        assignment_overrides: [...phoneMarks].map(([id, mark]) => ({ moodle_assignment_id: id, local_status: mark })),
      });
      const override = path.match(/^\/v4\/sync\/assignments\/(\d+)\/override$/);
      if (!override && !path.endsWith("/preferences")) return fakeTeachingTerm(request, response);
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString()) as { local_status: string };
      if (!override) {
        reported = body;
        return reply(200, {});
      }
      const id = Number(override[1]);
      patches.push({ id, mark: body.local_status });
      phoneMarks.set(id, body.local_status);
      revision++;
      return reply(200, { local_status: body.local_status, applied: true, local_status_hlc: revision });
    });

    await signInAndShowAll(page);
    await expectAssignmentMenu(page, "Graph traversal", ignored);
    const settings = await openSettings(desktop, page, "tigersync");
    const syncAssignments = settings.getByRole("switch", { name: "Assignments", exact: true });
    await syncAssignments.click();
    await expect.poll(() => reported).toMatchObject({ cloud_sync_enabled: true, sync_assignments: false });

    phoneMarks.set(31, "archived");
    revision++;
    await revisitHome(page);
    await assignmentFilter(page, "All").click();
    await chooseAssignmentMenuEntry(page, "Graph traversal", "Undo ignore");
    await expectAssignmentMenu(page, "Graph traversal", unmarked);
    await expectAssignmentMenu(page, "Group network report", unmarked);
    await openSettings(desktop, page, "tigersync");
    await expect(syncAssignments).not.toBeChecked();
    expect(patches).toEqual([]);

    await syncAssignments.click();
    const conflict = settings.getByRole("alertdialog", { name: "Sync conflict", exact: true });
    await expect(conflict).toHaveAccessibleDescription(
      "Sync was re-enabled and your local data differs from the server: Assignment status: different on server",
    );
    await settings.keyboard.press("Escape");
    await expect(conflict).toBeVisible();
    expect(patches).toEqual([]);
    await conflict.getByRole("button", { name: keepLocal ? "Use local" : "Use server", exact: true }).click();
    await expect(conflict).toBeHidden();

    if (keepLocal) {
      await expect.poll(() => patches).toEqual([{ id: 11, mark: "none" }, { id: 31, mark: "none" }]);
    }
    await revisitHome(page);
    await assignmentFilter(page, "All").click();
    await expectAssignmentMenu(page, "Graph traversal", keepLocal ? unmarked : ignored);
    await expectAssignmentMenu(page, "Group network report", keepLocal ? unmarked : ignored);
    await page.evaluate(() => window.tigerDuck.requestTigerSync(true));
    expect(patches).toEqual(keepLocal ? [{ id: 11, mark: "none" }, { id: 31, mark: "none" }] : []);
  });
}

test("a synced course ignore removes personal marks from the menu until the course is unignored", async ({
  page, backendHandler, schoolHandler,
}, testInfo) => {
  schoolHandler.respond = fakeAssignmentSchool({
    reportSubmitted: false,
    extraAlgorithmAssignments: [{ id: 12, cmid: 1012, name: "Individual exercise", duedate: 0, nosubmissions: 0 }],
  });
  let ignoredCourse = true;
  let revision = 1;
  // The pre-upgrade cache knows the revision but has never pulled course ignores.
  const syncPath = desktopProfilePath(testInfo, "feature-cache", "personal", "tigersync");
  await mkdir(syncPath, { recursive: true });
  await writeFile(join(syncPath, "courses.json"), JSON.stringify({
    data: { owner: accountCacheKey(fakeStudentId), revision, terms: {} },
    lastUpdatedAt: new Date().toISOString(),
  }));
  backendHandler.respond = withFakeTigerDuckLogin((request, response) => {
    const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    const reply = (body: unknown) =>
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
    if (path.endsWith("/preferences")) return reply({});
    if (path === "/v4/sync/revision") return reply({ revision });
    if (path === "/v4/sync") return reply({
      returned_until_revision: revision, has_more: false,
      changes: [{ entity_type: "course_override", operation: "upsert" }],
    });
    if (path === "/v4/sync/full") return reply({
      current_revision: revision,
      courses: [{ course_key: "client:1142:CS100001", course_name: "Algorithms" }],
      course_overrides: [{
        semester: "1142", course_no: "CS100001", ignore_assignments: ignoredCourse,
        ignore_assignments_updated_at: "2026-10-01T00:00:00Z",
      }],
      assignments: [],
      assignment_overrides: [{ moodle_assignment_id: 12, local_status: "locally_completed" }],
    });
    return fakeTeachingTerm(request, response);
  });

  await signInToSchool(page);
  await expect(assignmentTitles(page)).toHaveText(["Group network report"]);
  await expectAssignmentMenu(page, "Group network report", unmarked);
  await assignmentFilter(page, "Ignored").click();
  await expect(assignmentRow(page, "Graph traversal").getByText("Ignored", { exact: true })).toBeVisible();
  await expectAssignmentMenu(page, "Graph traversal", openOnly);
  await expectAssignmentMenu(page, "Individual exercise", openOnly);
  await expect(page.evaluate(() => window.tigerDuck.setAssignmentPersonalMark(11, "archived")))
    .rejects.toThrow("Course assignments are ignored");

  ignoredCourse = false;
  revision++;
  await revisitHome(page);
  await assignmentFilter(page, "Incomplete").click();
  await expect(assignmentTitles(page)).toHaveText(["Graph traversal", "Group network report"]);
  await expectAssignmentMenu(page, "Graph traversal", unmarked);
  await assignmentFilter(page, "Ignored").click();
  await expect(assignmentTitles(page)).toHaveText(["Individual exercise"]);
  await expectAssignmentMenu(page, "Individual exercise", ignored);
});

test("a failed course override reload keeps ignored assignments ignored until Retry", async ({
  desktop, page, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = fakeTeachingTerm;
  schoolHandler.respond = fakeAssignmentSchool({ reportSubmitted: false });
  const directory = desktopProfilePath(testInfo, "feature-cache", "personal", "timetable");
  const file = join(directory, "course-overrides.json");
  const saveOverrides = (ignoreReport: boolean) => writeFile(file, JSON.stringify({
    data: { owner: accountCacheKey(fakeStudentId), courses: {
      "client:1142:CS100001": { names: {}, ignoreAssignments: true },
      "client:1142:CS200001": { names: {}, ignoreAssignments: ignoreReport },
    } },
    lastUpdatedAt: new Date().toISOString(),
  }));
  await mkdir(directory, { recursive: true });
  await saveOverrides(false);

  await signInToSchool(page);
  await expect(assignmentTitles(page)).toHaveText(["Group network report"]);

  await saveOverrides(true);
  await desktop.evaluate(({ BrowserWindow }, { file, channel }) => {
    const fs = process.getBuiltinModule("node:fs/promises") as typeof import("node:fs/promises");
    const read = fs.readFile;
    fs.readFile = (async (path: Parameters<typeof read>[0], ...args: unknown[]) => {
      if (path === file) {
        fs.readFile = read;
        throw Object.assign(new Error("File is busy"), { code: "EBUSY" });
      }
      return Reflect.apply(read, fs, [path, ...args]);
    }) as typeof read;
    BrowserWindow.getAllWindows()[0].webContents.send(channel);
  }, { file, channel: IPC_CHANNELS.coursesSynced });

  const retry = upcomingAssignments(page).getByRole("alert").getByRole("button", { name: "Retry", exact: true });
  await expect(retry).toBeVisible();
  // Graph traversal's course stays ignored: the failed read does not count as "no ignores".
  await expect(assignmentTitles(page)).toHaveText(["Group network report"]);

  await retry.click();
  await expect(retry).toBeHidden();
  await expect(upcomingAssignments(page).getByText("No incomplete assignments", { exact: true })).toBeVisible();
  await assignmentFilter(page, "Ignored").click();
  await expect(assignmentTitles(page)).toHaveText(["Graph traversal", "Group network report"]);
  await expectAssignmentMenu(page, "Group network report", openOnly);
});

test("a legacy assignment cache applies course ignores only after the overrides and teaching term load", async ({
  desktop, page, backendHandler, schoolHandler,
}, testInfo) => {
  const school = fakeAssignmentSchool();
  schoolHandler.respond = (request, response) => {
    if (request.url?.startsWith("/webservice/rest/server.php")) return request.socket.destroy();
    return school(request, response);
  };
  const releaseTerm = Promise.withResolvers<void>();
  backendHandler.respond = (request, response) => {
    if (request.url === "/v4/calendar/semesters") {
      void releaseTerm.promise.then(() => fakeTeachingTerm(request, response));
    } else {
      fakeTeachingTerm(request, response);
    }
  };
  const owner = accountCacheKey(fakeStudentId);
  const assignments = desktopProfilePath(testInfo, "feature-cache", "personal", "assignments");
  const overrides = desktopProfilePath(testInfo, "feature-cache", "personal", "timetable");
  const overrideFile = join(overrides, "course-overrides.json");
  const lastUpdatedAt = new Date().toISOString();
  // Saved by the first version, before assignment caches recorded their teaching term.
  const cachedAssignment = {
    id: 11, cmid: 1011, title: "Cached assignment", courseNo: "CS100001", courseName: "Algorithms",
    dueAt: null, cutoffAt: null, submission: { status: "unsubmitted", submittedAt: null, extensionDueAt: null },
  };
  await Promise.all([mkdir(assignments, { recursive: true }), mkdir(overrides, { recursive: true })]);
  await Promise.all([
    writeFile(join(assignments, `${owner}.json`), JSON.stringify({
      data: { items: [cachedAssignment, { ...cachedAssignment, id: 31, title: "Other assignment", courseNo: "CS200001" }] },
      lastUpdatedAt,
    })),
    writeFile(overrideFile, JSON.stringify({
      data: { owner, courses: {
        "client:1142:CS100001": { names: {}, ignoreAssignments: true },
        "client:1141:CS200001": { names: {}, ignoreAssignments: true },
      } },
      lastUpdatedAt,
    })),
  ]);
  await desktop.evaluate(({ app }, path) => {
    const fs = process.getBuiltinModule("node:fs/promises") as typeof import("node:fs/promises");
    const read = fs.readFile;
    const gate = Promise.withResolvers<void>();
    Reflect.set(app, "releaseCourseOverrides", gate.resolve);
    fs.readFile = (async (file: Parameters<typeof read>[0], ...args: unknown[]) => {
      if (file === path) await gate.promise;
      return Reflect.apply(read, fs, [file, ...args]);
    }) as typeof read;
  }, overrideFile);

  await signInAndShowAll(page);
  try {
    // Until both load, Home claims nothing about which assignments are ignored.
    await expect(assignmentFilter(page, "All")).toHaveAttribute("aria-pressed", "true");
    await expect.soft(assignmentTitles(page)).toHaveCount(0, { timeout: 1000 });
    await expect.soft(upcomingAssignments(page).getByText("No assignments", { exact: true }))
      .toBeHidden({ timeout: 1000 });
  } finally {
    await desktop.evaluate(({ app }) => Reflect.get(app, "releaseCourseOverrides")());
    releaseTerm.resolve();
  }

  await expect(assignmentTitles(page)).toHaveText(["Cached assignment", "Other assignment"]);
  await assignmentFilter(page, "Incomplete").click();
  await expect(assignmentTitles(page)).toHaveText(["Other assignment"]);
  await expectAssignmentMenu(page, "Other assignment", unmarked);
  await assignmentFilter(page, "Ignored").click();
  await expect(assignmentTitles(page)).toHaveText(["Cached assignment"]);
  await expect(assignmentRow(page, "Cached assignment").getByText("Ignored", { exact: true })).toBeVisible();
  await expectAssignmentMenu(page, "Cached assignment", openOnly);
});

test("TigerSync registers a graded assignment as complete when sending a queued mark", async ({
  page, backendHandler, schoolHandler,
}) => {
  const assignmentStatus = new Map<number, unknown>();
  schoolHandler.respond = fakeAssignmentSchool({
    assignmentStatus,
    extraNetworkAssignments: [{ id: 32, cmid: 4032, name: "Participation", duedate: 2_000_000_000, nosubmissions: 1 }],
  });
  let allowOverride = false;
  let blocked = 0;
  let accepted = 0;
  let uploads = 0;
  let uploaded: unknown;
  backendHandler.respond = withFakeTigerDuckLogin(async (request, response) => {
    const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    const reply = (status: number, body: unknown) =>
      response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    if (path === "/v4/sync/revision") return reply(200, { revision: 1 });
    if (path === "/v4/sync/full") return reply(200, {
      current_revision: 1, courses: [], course_overrides: [], assignments: [], assignment_overrides: [],
    });
    if (path === "/v4/sync/assignments/32/override") {
      if (!allowOverride) {
        blocked++;
        return reply(503, {});
      }
      if (!uploaded) return reply(404, { error: "assignment_not_found" });
      accepted++;
      return reply(200, { local_status: "locally_completed", applied: true });
    }
    if (path === "/v4/sync/assignments/upload") {
      uploads++;
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      uploaded = JSON.parse(Buffer.concat(chunks).toString()).assignments;
      return reply(200, { upserted: 1 });
    }
    return fakeTeachingTerm(request, response);
  });
  await signInAndShowAll(page);
  await expect(page.getByRole("button", { name: "Refresh", exact: true })).toBeEnabled();
  await chooseAssignmentMenuEntry(page, "Participation", "Ignore");
  await expect.poll(() => blocked).toBeGreaterThan(0);

  assignmentStatus.set(32, { feedback: { gradefordisplay: "0 / 100" } });
  await page.keyboard.press("Control+r");
  await expect(assignmentRow(page, "Participation")).toContainText("Submitted");
  await expect(page.getByRole("button", { name: "Refresh", exact: true })).toBeEnabled();
  allowOverride = true;
  await page.keyboard.press("Control+r");
  await expect.poll(() => uploaded).toEqual([expect.objectContaining({
    moodle_assignment_id: 32, is_submitted: true,
  })]);
  await expect.poll(() => accepted).toBe(1);
  // Join the recovery pass, then run another pass at the same revision.
  await page.evaluate(() => window.tigerDuck.requestTigerSync(true));
  await page.evaluate(() => window.tigerDuck.requestTigerSync(true));
  expect({ uploads, accepted }).toEqual({ uploads: 1, accepted: 1 });
});

test("unsent marks survive relaunch and sync for their own assignments", async ({
  backendHandler, backendOrigin, schoolHandler, schoolOrigin,
}, testInfo) => {
  let syncAvailable = false;
  const uploadedMarks: Record<string, unknown> = {};
  backendHandler.respond = withFakeTigerDuckLogin(async (request, response) => {
    const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    if (!path.startsWith("/v4/sync")) return fakeTeachingTerm(request, response);
    const reply = (status: number, body: unknown) =>
      response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    if (!syncAvailable) return reply(503, {});
    if (path === "/v4/sync/full") return reply(200, {
      current_revision: 1,
      courses: [],
      course_overrides: [],
      assignments: [],
      assignment_overrides: [],
    });
    if (path === "/v4/sync/revision") return reply(200, { revision: 1 });
    const id = path.match(/^\/v4\/sync\/assignments\/(\d+)\/override$/)?.[1];
    if (!id) return reply(404, {});
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const { local_status: mark } = JSON.parse(Buffer.concat(chunks).toString()) as { local_status: string };
    uploadedMarks[id] = mark;
    return reply(200, { local_status: mark, applied: true });
  });
  schoolHandler.respond = fakeAssignmentSchool({ reportSubmitted: false });
  const options = {
    systemLanguages: ["en-US"],
    testEndpoints: { backend: backendOrigin, school: schoolOrigin },
    testKeystore: "available" as const,
  };

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await signInAndShowAll(page);
    await chooseAssignmentMenuEntry(page, "Graph traversal", "Ignore");
    await chooseAssignmentMenuEntry(page, "Group network report", "Ignore");
    await expectAssignmentMenu(page, "Graph traversal", ignored);
    await expectAssignmentMenu(page, "Group network report", ignored);
  }, testInfo, options);

  syncAvailable = true;
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await assignmentFilter(page, "All").click();
    await expectAssignmentMenu(page, "Graph traversal", ignored);
    await expectAssignmentMenu(page, "Group network report", ignored);
    await expect.poll(() => uploadedMarks).toEqual({ 11: "archived", 31: "archived" });
  }, testInfo, options);
});

test("signing out clears personal marks even while edits are being saved", async ({
  desktop, page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = fakeTeachingTerm;
  schoolHandler.respond = fakeAssignmentSchool();
  await signInAndShowAll(page);
  await chooseAssignmentMenuEntry(page, "Graph traversal", "Ignore");
  await expectAssignmentMenu(page, "Graph traversal", ignored);

  // The mark never reached TigerSync, so Sign out asks first; the sign-out starts when it is confirmed.
  const signOut = await signOutButton(desktop, page);
  await signOut.click();
  const confirm = signOut.page().getByRole("alertdialog", { name: "Sign out", exact: true })
    .getByRole("button", { name: "Sign out", exact: true });
  await confirm.evaluate(async (button) => {
    // Queue edits for Graph traversal and start sign-out in the same renderer turn.
    const writes = Array.from({ length: 12 }, () => window.tigerDuck.setAssignmentPersonalMark(11, "archived"));
    (button as HTMLButtonElement).click();
    await Promise.allSettled(writes);
  });
  await signInAndShowAll(page);

  await expectAssignmentMenu(page, "Graph traversal", unmarked);
});
