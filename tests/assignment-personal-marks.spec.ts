import type { Page } from "@playwright/test";
import { withDesktop } from "./fixtures/electron";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { fakePassword, fakeStudentId, withFakeTigerDuckLogin } from "./fixtures/school-login";

test.use({ systemLanguages: ["en-US"] });

async function signInAndOpenAssignments(page: Page) {
  const login = page.getByRole("dialog", { name: "Sign in to school system" });
  await login.getByLabel("Student ID", { exact: true }).fill(fakeStudentId);
  await login.getByLabel("Password", { exact: true }).fill(fakePassword);
  await login.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("button", { name: "Assignments", exact: true }).click();
}

test("TigerSync exchanges personal marks and leaves formal Moodle status intact", async ({
  page, backendHandler, schoolHandler,
}) => {
  schoolHandler.respond = fakeAssignmentSchool();
  let uploaded: unknown;
  let phoneMark = "ignored";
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
      assignments: [{ id: 401, moodle_assignment_id: 31 }],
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

  const report = page.getByRole("listitem").filter({ hasText: "Group network report" });
  await expect(report.getByRole("combobox", { name: "Assignment personal mark" })).toHaveValue("archived");
  await expect(report.getByText("Submitted", { exact: true })).toBeVisible();

  const graph = page.getByRole("listitem").filter({ hasText: "Graph traversal" });
  const mark = graph.getByRole("combobox", { name: "Assignment personal mark" });
  await mark.selectOption("locally_completed");
  await expect.poll(() => sent).toEqual({ local_status: "locally_completed", age_ms: expect.any(Number) });
  expect(uploaded).toEqual([expect.objectContaining({
    moodle_assignment_id: 11,
    title: "Graph traversal",
    moodle_url: "https://moodle2.ntust.edu.tw/mod/assign/view.php?id=1011",
    is_submitted: false,
  })]);
  await expect(graph.getByText("Not submitted yet", { exact: true })).toBeVisible();
  await expect(page.getByText("Incomplete assignments (1)", { exact: true })).toBeVisible();

  await mark.selectOption("");
  await expect.poll(() => sent).toEqual({ local_status: "none", age_ms: expect.any(Number) });
  await expect(mark).toHaveValue("");

  rejectEdit = true;
  await mark.selectOption("locally_completed");
  await expect(mark).toHaveValue("archived");

  phoneMark = "locally_completed";
  revision++;
  const reportMark = report.getByRole("combobox", { name: "Assignment personal mark" });
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(page.getByText("Assignment status: different on server", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Use Server", exact: true }).click();
  await page.getByRole("button", { name: "Assignments", exact: true }).click();
  await expect(reportMark).toHaveValue("locally_completed");
});

for (const keepLocal of [false, true]) {
  test(`assignment sync stays off until re-enabled and applies ${keepLocal ? "Use Local" : "Use Server"}`, async ({
    page, backendHandler, schoolHandler,
  }) => {
    schoolHandler.respond = fakeAssignmentSchool();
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
    const graph = page.getByRole("listitem").filter({ hasText: "Graph traversal" })
      .getByRole("combobox", { name: "Assignment personal mark" });
    const report = page.getByRole("listitem").filter({ hasText: "Group network report" })
      .getByRole("combobox", { name: "Assignment personal mark" });
    await expect(graph).toHaveValue("archived");
    const settings = page.getByRole("button", { name: "Settings", exact: true });
    const assignments = page.getByRole("button", { name: "Assignments", exact: true });
    await settings.click();
    const syncAssignments = page.getByRole("switch", { name: "Assignments", exact: true });
    await syncAssignments.click();
    await expect.poll(() => reported).toMatchObject({ cloud_sync_enabled: true, sync_assignments: false });

    phoneMarks.set(31, "archived");
    revision++;
    await assignments.click();
    await graph.selectOption("locally_completed");
    await expect(graph).toHaveValue("locally_completed");
    await expect(report).toHaveValue("");
    await settings.click();
    await expect(syncAssignments).not.toBeChecked();
    expect(patches).toEqual([]);

    await syncAssignments.click();
    await expect(page.getByText("Assignment status: different on server", { exact: true })).toBeVisible();
    expect(patches).toEqual([]);
    await page.getByRole("button", { name: keepLocal ? "Use Local" : "Use Server", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Sync Conflict" })).toBeHidden();

    if (keepLocal) {
      await expect.poll(() => patches).toEqual([{ id: 11, mark: "locally_completed" }, { id: 31, mark: "none" }]);
    }
    await assignments.click();
    await expect(graph).toHaveValue(keepLocal ? "locally_completed" : "archived");
    await expect(report).toHaveValue(keepLocal ? "" : "archived");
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
  const mark = graph.getByRole("combobox", { name: "Assignment personal mark" });
  const incomplete = page.getByText("Incomplete assignments (1)", { exact: true });
  await expect(mark).toHaveValue("");
  await mark.selectOption({ label: "Completed locally" });
  await expect(mark).toHaveValue("locally_completed");
  await expect(graph.getByText("Formal submission status", { exact: true })).toBeVisible();
  await expect(graph.getByText("Not submitted yet", { exact: true })).toBeVisible();
  await expect(incomplete).toBeVisible();

  await mark.selectOption({ label: "No mark" });
  await expect(mark).toHaveValue("");
  await expect(graph.getByText("Not submitted yet", { exact: true })).toBeVisible();
  await expect(incomplete).toBeVisible();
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
  schoolHandler.respond = fakeAssignmentSchool();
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
    const graphMark = graph.getByRole("combobox", { name: "Assignment personal mark" });
    const reportMark = report.getByRole("combobox", { name: "Assignment personal mark" });
    await graphMark.selectOption({ label: "Completed locally" });
    await reportMark.selectOption({ label: "Archived" });
    await expect(graphMark).toHaveValue("locally_completed");
    await expect(reportMark).toHaveValue("archived");
    await expect(report.getByText("Submitted", { exact: true })).toBeVisible();
  }, testInfo, options);

  syncAvailable = true;
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await page.getByRole("button", { name: "Assignments", exact: true }).click();
    const graph = page.getByRole("listitem").filter({ hasText: "Graph traversal" });
    const report = page.getByRole("listitem").filter({ hasText: "Group network report" });
    await expect(graph.getByRole("combobox", { name: "Assignment personal mark" })).toHaveValue("locally_completed");
    await expect(report.getByRole("combobox", { name: "Assignment personal mark" })).toHaveValue("archived");
    await expect(report.getByText("Submitted", { exact: true })).toBeVisible();
    await expect.poll(() => uploadedMarks).toEqual({ 11: "locally_completed", 31: "archived" });
  }, testInfo, options);
});

test("signing out clears personal marks even while edits are being saved", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = fakeTeachingTerm;
  schoolHandler.respond = fakeAssignmentSchool();
  await signInAndOpenAssignments(page);

  const graph = page.getByRole("listitem").filter({ hasText: "Graph traversal" });
  const mark = graph.getByRole("combobox", { name: "Assignment personal mark" });
  await mark.selectOption({ label: "Completed locally" });
  await expect(mark).toHaveValue("locally_completed");

  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Sign out", exact: true }).evaluate(async (button) => {
    // Queue edits for Graph traversal and start sign-out in the same renderer turn.
    const writes = Array.from({ length: 12 }, () => window.tigerDuck.setAssignmentPersonalMark(11, "archived"));
    (button as HTMLButtonElement).click();
    await Promise.allSettled(writes);
  });
  await signInAndOpenAssignments(page);

  await expect(mark).toHaveValue("");
});
