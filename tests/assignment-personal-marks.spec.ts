import type { Page } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { accountCacheKey } from "../src/main/account-cache-key";
import { IPC_CHANNELS } from "../src/shared/desktop-api";
import { desktopProfilePath, withDesktop } from "./fixtures/electron";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { fakeStudentId, withFakeTigerDuckLogin } from "./fixtures/school-login";
import { openFromMore } from "./fixtures/navigation";
import { openSettings, signOutButton } from "./fixtures/settings";
import { signInToSchool } from "./fixtures/sign-in";

test.use({ systemLanguages: ["en-US"] });

const markAction = (row: ReturnType<Page["getByRole"]>, mark: "" | "archived" | "locally_completed") =>
  row.getByRole("button", {
    name: { "": "Mark complete", archived: "Undo ignore", locally_completed: "Undo mark as complete" }[mark],
    exact: true,
  });

const assignmentFilter = (page: Page, name: "All" | "Ignored" | "Incomplete") =>
  page.getByRole("group", { name: "Assignment filter" }).getByRole("button", { name, exact: true });

async function signInAndOpenAssignments(page: Page, showAll = true) {
  await signInToSchool(page);
  await openFromMore(page, "Assignments");
  if (showAll) await assignmentFilter(page, "All").click();
}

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
    if (rejectEdit) return reply(200, { local_status: "archived", applied: false, local_status_hlc: 200 });
    return reply(200, { local_status: body.local_status, applied: true, local_status_hlc: 100 });
  });
  await signInAndOpenAssignments(page);

  const graph = page.getByRole("listitem").filter({ hasText: "Graph traversal" });
  await expect(markAction(graph, "")).toHaveAccessibleDescription("Graph traversal");
  const report = page.getByRole("listitem").filter({ hasText: "Group network report" });
  await expect(report.getByText("Submitted", { exact: true })).toBeVisible();
  await expect(report.getByRole("button", { name: /^(Mark complete|Ignore|Undo)/ })).toHaveCount(0);

  await expect(graph.getByRole("button", { name: "Ignore", exact: true })).toHaveAccessibleDescription("Graph traversal");
  await markAction(graph, "").click();
  await expect.poll(() => sent).toEqual({ local_status: "locally_completed", age_ms: expect.any(Number) });
  expect(uploaded).toEqual([expect.objectContaining({
    moodle_assignment_id: 11,
    title: "Graph traversal",
    moodle_url: "https://moodle2.ntust.edu.tw/mod/assign/view.php?id=1011",
    is_submitted: false,
  })]);
  await expect(graph.getByText("Not submitted yet", { exact: true })).toBeVisible();
  await expect(page.getByText("Incomplete assignments (0)", { exact: true })).toBeVisible();
  await expect(markAction(graph, "locally_completed")).toHaveAccessibleDescription("Graph traversal");

  await markAction(graph, "locally_completed").click();
  await expect.poll(() => sent).toEqual({ local_status: "none", age_ms: expect.any(Number) });
  await expect(markAction(graph, "")).toBeVisible();

  rejectEdit = true;
  await markAction(graph, "").click();
  await expect(markAction(graph, "archived")).toBeVisible();

  phoneMark = "locally_completed";
  phoneAssignmentId = 11;
  revision++;
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  // The Mac app asks about marks changed on another device on Home only.
  await page.getByRole("navigation", { name: "TigerDuck" }).getByRole("button", { name: "Home", exact: true }).click();
  const conflict = page.getByRole("alertdialog", { name: "Sync Conflict", exact: true });
  await expect(conflict).toHaveAccessibleDescription(
    "Some items differ between this device and the server: • Assignment: Graph traversal Local: Ignored → Server: Completed",
  );
  await conflict.getByRole("button", { name: "Use Server", exact: true }).click();
  await expect(conflict).toBeHidden();
  await openFromMore(page, "Assignments");
  await assignmentFilter(page, "All").click();
  await expect(markAction(graph, "locally_completed")).toBeVisible();
});

for (const keepLocal of [false, true]) {
  test(`assignment sync stays off until re-enabled and applies ${keepLocal ? "Use Local" : "Use Server"}`, async ({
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

    await signInAndOpenAssignments(page);
    const graph = page.getByRole("listitem").filter({ hasText: "Graph traversal" });
    const report = page.getByRole("listitem").filter({ hasText: "Group network report" });
    await expect(markAction(graph, "archived")).toBeVisible();
    const settings = await openSettings(desktop, page, "tigersync");
    const syncAssignments = settings.getByRole("switch", { name: "Assignments", exact: true });
    await syncAssignments.click();
    await expect.poll(() => reported).toMatchObject({ cloud_sync_enabled: true, sync_assignments: false });

    phoneMarks.set(31, "archived");
    revision++;
    await openFromMore(page, "Assignments");
    await assignmentFilter(page, "All").click();
    await markAction(graph, "archived").click();
    await markAction(graph, "").click();
    await expect(markAction(graph, "locally_completed")).toBeVisible();
    await expect(markAction(report, "")).toBeVisible();
    await openSettings(desktop, page, "tigersync");
    await expect(syncAssignments).not.toBeChecked();
    expect(patches).toEqual([]);

    await syncAssignments.click();
    const conflict = settings.getByRole("alertdialog", { name: "Sync Conflict", exact: true });
    await expect(conflict).toHaveAccessibleDescription(
      "Sync was re-enabled and your local data differs from the server: Assignment status: different on server",
    );
    expect(patches).toEqual([]);
    await conflict.getByRole("button", { name: keepLocal ? "Use Local" : "Use Server", exact: true }).click();
    await expect(conflict).toBeHidden();

    if (keepLocal) {
      await expect.poll(() => patches).toEqual([{ id: 11, mark: "locally_completed" }, { id: 31, mark: "none" }]);
    }
    await openFromMore(page, "Assignments");
    await assignmentFilter(page, "All").click();
    await expect(markAction(graph, keepLocal ? "locally_completed" : "archived")).toBeVisible();
    await expect(markAction(report, keepLocal ? "" : "archived")).toBeVisible();
    if (!keepLocal) expect(patches).toEqual([]);
  });
}

test("students set and clear a personal completion mark alongside formal Moodle status", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = fakeTeachingTerm;
  schoolHandler.respond = fakeAssignmentSchool();
  await signInAndOpenAssignments(page);

  const graph = page.getByRole("listitem").filter({ hasText: "Graph traversal" });
  const incomplete = page.getByText("Incomplete assignments (1)", { exact: true });
  await expect(markAction(graph, "")).toBeVisible();
  await markAction(graph, "").click();
  await expect(markAction(graph, "locally_completed")).toBeVisible();
  await expect(graph.getByText("Submission", { exact: true })).toBeVisible();
  await expect(graph.getByText("Not submitted yet", { exact: true })).toBeVisible();
  await expect(page.getByText("Incomplete assignments (0)", { exact: true })).toBeVisible();

  await markAction(graph, "locally_completed").click();
  await expect(markAction(graph, "")).toBeVisible();
  await expect(graph.getByText("Not submitted yet", { exact: true })).toBeVisible();
  await expect(incomplete).toBeVisible();
});

test("a synced course ignore hides personal mark actions until the course is unignored", async ({
  page, backendHandler, schoolHandler,
}, testInfo) => {
  schoolHandler.respond = fakeAssignmentSchool({ reportSubmitted: false });
  let ignored = true;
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
      courses: [],
      course_overrides: [{ course_key: "client:1142:CS100001", ignore_assignments: ignored }],
      assignments: [],
      assignment_overrides: [],
    });
    return fakeTeachingTerm(request, response);
  });

  await signInAndOpenAssignments(page, false);
  const graph = page.getByRole("listitem").filter({ hasText: "Graph traversal" });
  const report = page.getByRole("listitem").filter({ hasText: "Group network report" });
  const refresh = page.getByRole("button", { name: "Refresh", exact: true });
  await expect(markAction(report, "")).toBeVisible();
  await expect(graph).toBeHidden();
  await assignmentFilter(page, "Ignored").click();
  await expect(graph.getByText("Ignored", { exact: true })).toBeVisible();
  await expect(markAction(graph, "")).toBeHidden();
  await expect(page.evaluate(() => window.tigerDuck.setAssignmentPersonalMark(11, "locally_completed")))
    .rejects.toThrow("Course assignments are ignored");

  ignored = false;
  revision++;
  await refresh.click();
  await assignmentFilter(page, "Incomplete").click();
  await expect(markAction(graph, "")).toBeVisible();
});

test("a failed first course override read leaves ignore-dependent results unconfirmed until Retry", async ({
  desktop, page, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = fakeTeachingTerm;
  schoolHandler.respond = fakeAssignmentSchool({ reportSubmitted: false });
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

  await signInAndOpenAssignments(page, false);
  await expect(assignmentFilter(page, "Incomplete")).toBeVisible();
  const retry = page.getByRole("alert").getByRole("button", { name: "Retry", exact: true });
  await expect(retry).toBeVisible();
  const graph = page.getByRole("button", { name: "Graph traversal", exact: true });
  await expect.soft(graph).toBeHidden({ timeout: 1000 });
  await expect.soft(page.getByText(/^Incomplete assignments \(/)).toBeHidden({ timeout: 1000 });
  await assignmentFilter(page, "Ignored").click();
  await expect.soft(page.getByText("No ignored assignments")).toBeHidden({ timeout: 1000 });
  await assignmentFilter(page, "All").click();
  await expect(graph).toBeVisible();
  const graphRow = page.getByRole("listitem").filter({ has: graph });
  await expect.soft(graphRow.getByText("Not submitted yet", { exact: true })).toBeHidden({ timeout: 1000 });

  await desktop.evaluate(() => {
    const fs = process.getBuiltinModule("node:fs/promises")!;
    Reflect.get(fs, "restoreCourseOverrideRead")();
  });
  await retry.click();
  await expect(graphRow.getByText("Ignored", { exact: true })).toBeVisible();
  await assignmentFilter(page, "Ignored").click();
  await expect(graph).toBeVisible();
  await expect(page.getByText("Incomplete assignments (1)", { exact: true })).toBeVisible();
});

test("course override reloads hide actions and preserve ignored assignments on failure", async ({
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

  await signInAndOpenAssignments(page, false);
  const incomplete = page.getByText("Incomplete assignments (1)", { exact: true });
  const graph = page.getByRole("listitem").filter({ hasText: "Graph traversal" });
  const report = page.getByRole("listitem").filter({ hasText: "Group network report" });
  await expect(incomplete).toBeVisible();
  await expect(graph).toBeHidden();
  await expect(markAction(report, "")).toBeVisible();

  await saveOverrides(true);
  await desktop.evaluate(({ app, BrowserWindow }, { file, channel }) => {
    const fs = process.getBuiltinModule("node:fs/promises") as typeof import("node:fs/promises");
    const read = fs.readFile;
    const gate = Promise.withResolvers<void>();
    Reflect.set(app, "releaseCourseOverrides", gate.resolve);
    fs.readFile = (async (path: Parameters<typeof read>[0], ...args: unknown[]) => {
      if (path === file) {
        fs.readFile = read;
        await gate.promise;
        throw Object.assign(new Error("File is busy"), { code: "EBUSY" });
      }
      return Reflect.apply(read, fs, [path, ...args]);
    }) as typeof read;
    BrowserWindow.getAllWindows()[0].webContents.send(channel);
  }, { file, channel: IPC_CHANNELS.coursesSynced });

  try {
    await expect.soft(markAction(report, "")).toBeHidden();
    await expect(incomplete).toBeVisible();
  } finally {
    await desktop.evaluate(({ app }) => Reflect.get(app, "releaseCourseOverrides")());
  }
  await expect.soft(incomplete).toBeVisible();
  await expect.soft(graph).toBeHidden();
  await expect.soft(markAction(report, "")).toBeHidden();
  const retry = page.getByRole("alert").getByRole("button", { name: "Retry", exact: true });
  await expect(retry).toBeVisible();
  await retry.click();
  await expect(retry).toBeHidden();
  await expect(page.getByText("Incomplete assignments (0)", { exact: true })).toBeVisible();
  await expect(graph).toBeHidden();
  await expect(report).toBeHidden();
  await assignmentFilter(page, "Ignored").click();
  await expect(report.getByText("Ignored", { exact: true })).toBeVisible();
  await expect(markAction(report, "")).toBeHidden();
});

test("a legacy assignment cache applies course ignores and waits for overrides before showing mark actions", async ({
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

  await signInAndOpenAssignments(page, false);
  const cached = page.getByRole("listitem").filter({ hasText: "Cached assignment" });
  const other = page.getByRole("listitem").filter({ hasText: "Other assignment" });
  try {
    await expect(cached).toBeVisible();
    await expect(other).toBeVisible();
    await expect(assignmentFilter(page, "All")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText(/^Incomplete assignments \(/)).toBeHidden();
    await expect(markAction(cached, "")).toBeHidden();
    await expect(markAction(other, "")).toBeHidden();
  } finally {
    await desktop.evaluate(({ app }) => Reflect.get(app, "releaseCourseOverrides")());
    releaseTerm.resolve();
  }

  await expect(markAction(other, "")).toBeVisible();
  await expect(cached).toBeHidden();
  await expect(page.getByText("Incomplete assignments (1)", { exact: true })).toBeVisible();
  await assignmentFilter(page, "Ignored").click();
  await expect(other).toBeHidden();
  await expect(cached.getByText("Ignored", { exact: true })).toBeVisible();
  await expect(markAction(cached, "")).toBeHidden();
  await expect(markAction(cached, "archived")).toBeHidden();
  await cached.getByRole("button", { name: "Cached assignment" }).click();
  await expect(cached.getByRole("article")).toContainText("Not submitted yet");
  await assignmentFilter(page, "All").click();
  await expect(cached).toBeVisible();
  await expect(other).toBeVisible();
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
    await signInAndOpenAssignments(page);
    const graph = page.getByRole("listitem").filter({ hasText: "Graph traversal" });
    const report = page.getByRole("listitem").filter({ hasText: "Group network report" });
    await markAction(graph, "").click();
    await report.getByRole("button", { name: "Ignore", exact: true }).click();
    await expect(markAction(graph, "locally_completed")).toBeVisible();
    await expect(markAction(report, "archived")).toBeVisible();
    await expect(report.getByText("Not submitted yet", { exact: true })).toBeVisible();
  }, testInfo, options);

  syncAvailable = true;
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await openFromMore(page, "Assignments");
    await assignmentFilter(page, "All").click();
    const graph = page.getByRole("listitem").filter({ hasText: "Graph traversal" });
    const report = page.getByRole("listitem").filter({ hasText: "Group network report" });
    await expect(markAction(graph, "locally_completed")).toBeVisible();
    await expect(markAction(report, "archived")).toBeVisible();
    await expect(report.getByText("Not submitted yet", { exact: true })).toBeVisible();
    await expect.poll(() => uploadedMarks).toEqual({ 11: "locally_completed", 31: "archived" });
  }, testInfo, options);
});

test("signing out clears personal marks even while edits are being saved", async ({
  desktop, page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = fakeTeachingTerm;
  schoolHandler.respond = fakeAssignmentSchool();
  await signInAndOpenAssignments(page);

  const graph = page.getByRole("listitem").filter({ hasText: "Graph traversal" });
  await markAction(graph, "").click();
  await expect(markAction(graph, "locally_completed")).toBeVisible();

  await (await signOutButton(desktop, page)).evaluate(async (button) => {
    // Queue edits for Graph traversal and start sign-out in the same renderer turn.
    const writes = Array.from({ length: 12 }, () => window.tigerDuck.setAssignmentPersonalMark(11, "archived"));
    (button as HTMLButtonElement).click();
    await Promise.allSettled(writes);
  });
  await signInAndOpenAssignments(page);

  await expect(markAction(graph, "")).toBeVisible();
});
