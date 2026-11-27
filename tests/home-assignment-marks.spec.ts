import type { Page } from "@playwright/test";
import type { RequestListener } from "node:http";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { accountCacheKey } from "../src/main/account-cache-key";
import { IPC_CHANNELS } from "../src/shared/desktop-api";
import { desktopProfilePath } from "./fixtures/electron";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { fakeStudentId, withFakeTigerDuckLogin } from "./fixtures/school-login";
import { signInToSchool } from "./fixtures/sign-in";
import { switchAwayAndBack } from "./fixtures/window-return";

test.use({ systemLanguages: ["en-US"] });

function upcomingAssignments(page: Page) {
  return page.getByRole("region", { name: "Upcoming Assignments", exact: true });
}

function assignmentFilter(page: Page, name: "All" | "Ignored" | "Incomplete") {
  return upcomingAssignments(page).getByRole("group", { name: "Assignment filter" })
    .getByRole("button", { name, exact: true });
}

function assignmentTitles(page: Page) {
  return upcomingAssignments(page).getByRole("listitem").locator(".home-assignment-title");
}

function assignmentRow(page: Page, title: string) {
  return upcomingAssignments(page).getByRole("button", { name: new RegExp(`^${title}`) });
}

async function openMenu(page: Page, title: string) {
  await assignmentRow(page, title).click({ button: "right" });
  return page.getByRole("menu", { name: title, exact: true });
}

/** A TigerSync server holding the marks another device made, recording every mark this device sends. */
function fakeTigerSync(phoneMarks: Map<number, string> = new Map()) {
  const sent: Array<{ id: number; mark: string }> = [];
  let revision = 1;
  const respond: RequestListener = withFakeTigerDuckLogin(async (request, response) => {
    const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    const reply = (status: number, body: unknown) =>
      response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    if (path.endsWith("/preferences")) return reply(200, {});
    if (path === "/v4/sync/revision") return reply(200, { revision });
    if (path === "/v4/sync") return reply(409, { error: "sync_revision_expired" });
    if (path === "/v4/sync/full") return reply(200, {
      current_revision: revision,
      courses: [],
      course_overrides: [],
      assignments: [],
      assignment_overrides: [...phoneMarks].map(([id, mark]) => ({ moodle_assignment_id: id, local_status: mark })),
    });
    if (path === "/v4/sync/assignments/upload") return reply(200, { upserted: 1 });
    const override = path.match(/^\/v4\/sync\/assignments\/(\d+)\/override$/);
    if (!override) return fakeTeachingTerm(request, response);
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const { local_status: mark } = JSON.parse(Buffer.concat(chunks).toString()) as { local_status: string };
    const id = Number(override[1]);
    sent.push({ id, mark });
    phoneMarks.set(id, mark);
    revision++;
    return reply(200, { local_status: mark, applied: true, local_status_hlc: revision });
  });
  const changeOnPhone = (id: number, mark: string) => {
    phoneMarks.set(id, mark);
    revision++;
  };
  return { respond, sent, changeOnPhone };
}

test("marking a Home assignment complete from its context menu moves it out of Incomplete and syncs it", async ({
  page, backendHandler, schoolHandler,
}) => {
  schoolHandler.respond = fakeAssignmentSchool();
  const tigerSync = fakeTigerSync();
  backendHandler.respond = tigerSync.respond;
  await signInToSchool(page);
  await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);

  const menu = await openMenu(page, "Graph traversal");
  await expect(menu.getByRole("menuitem")).toHaveText(["Open in Moodle", "Mark complete", "Ignore"]);
  await menu.getByRole("menuitem", { name: "Mark complete", exact: true }).click();

  await expect(menu).toBeHidden();
  await expect(upcomingAssignments(page).getByText("No incomplete assignments", { exact: true })).toBeVisible();
  await expect.poll(() => tigerSync.sent).toEqual([{ id: 11, mark: "locally_completed" }]);
  await assignmentFilter(page, "All").click();
  await expect(assignmentRow(page, "Graph traversal").getByText("Mark as complete", { exact: true })).toBeVisible();

  const undo = await openMenu(page, "Graph traversal");
  await expect(undo.getByRole("menuitem")).toHaveText(["Open in Moodle", "Undo mark as complete"]);
  await undo.getByRole("menuitem", { name: "Undo mark as complete", exact: true }).click();
  await expect.poll(() => tigerSync.sent).toEqual([
    { id: 11, mark: "locally_completed" }, { id: 11, mark: "none" },
  ]);
  await assignmentFilter(page, "Incomplete").click();
  await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);
});

test("ignoring a Home assignment from its context menu moves it to Ignored, and Undo ignore brings it back", async ({
  page, backendHandler, schoolHandler,
}) => {
  schoolHandler.respond = fakeAssignmentSchool();
  const tigerSync = fakeTigerSync();
  backendHandler.respond = tigerSync.respond;
  await signInToSchool(page);
  await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);

  await (await openMenu(page, "Graph traversal")).getByRole("menuitem", { name: "Ignore", exact: true }).click();
  await expect(upcomingAssignments(page).getByText("No incomplete assignments", { exact: true })).toBeVisible();
  await expect.poll(() => tigerSync.sent).toEqual([{ id: 11, mark: "archived" }]);
  await assignmentFilter(page, "Ignored").click();
  await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);
  await expect(assignmentRow(page, "Graph traversal").getByText("Ignored", { exact: true })).toBeVisible();

  const undo = await openMenu(page, "Graph traversal");
  await expect(undo.getByRole("menuitem")).toHaveText(["Open in Moodle", "Undo ignore"]);
  await undo.getByRole("menuitem", { name: "Undo ignore", exact: true }).click();
  await expect(upcomingAssignments(page).getByText("No ignored assignments", { exact: true })).toBeVisible();
  await expect.poll(() => tigerSync.sent).toEqual([{ id: 11, mark: "archived" }, { id: 11, mark: "none" }]);
  await assignmentFilter(page, "Incomplete").click();
  await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);
});

test("marks made on another device show in the Home assignment list and its context menu", async ({
  page, backendHandler, schoolHandler,
}) => {
  schoolHandler.respond = fakeAssignmentSchool();
  const startTime = new Date("2026-03-02T09:00:00+08:00");
  await page.clock.install({ time: startTime });
  await page.clock.pauseAt(startTime.getTime() + 1_000);
  const tigerSync = fakeTigerSync(new Map([[11, "archived"]]));
  backendHandler.respond = tigerSync.respond;
  await signInToSchool(page);

  await expect(upcomingAssignments(page).getByText("No incomplete assignments", { exact: true })).toBeVisible();
  await assignmentFilter(page, "Ignored").click();
  await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);
  const menu = await openMenu(page, "Graph traversal");
  await expect(menu.getByRole("menuitem")).toHaveText(["Open in Moodle", "Undo ignore"]);
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();

  tigerSync.changeOnPhone(11, "none");
  // Returning to the window checks TigerSync at most once every 10 seconds.
  await page.clock.fastForward(10_000);
  await switchAwayAndBack(page);
  await expect(upcomingAssignments(page).getByText("No ignored assignments", { exact: true })).toBeVisible();
  await assignmentFilter(page, "Incomplete").click();
  await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);
  await expect((await openMenu(page, "Graph traversal")).getByRole("menuitem"))
    .toHaveText(["Open in Moodle", "Mark complete", "Ignore"]);
  expect(tigerSync.sent).toEqual([]);
});

test("submitted work and courses with ignored assignments offer only Open in Moodle", async ({
  desktop, page, backendHandler, schoolHandler, schoolOrigin,
}, testInfo) => {
  schoolHandler.respond = fakeAssignmentSchool();
  backendHandler.respond = fakeTeachingTerm;
  // The student ignores every assignment of the Algorithms course.
  const directory = desktopProfilePath(testInfo, "feature-cache", "personal", "timetable");
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, "course-overrides.json"), JSON.stringify({
    data: { owner: accountCacheKey(fakeStudentId), courses: {
      "client:1142:CS100001": { names: {}, ignoreAssignments: true },
    } },
    lastUpdatedAt: new Date().toISOString(),
  }));
  await desktop.evaluate(({ shell }) => {
    shell.openExternal = async (url) => { Reflect.set(shell, "testOpenedUrl", url); };
  });
  await signInToSchool(page);
  await assignmentFilter(page, "All").click();
  await expect(assignmentTitles(page)).toHaveText(["Graph traversal", "Group network report"]);

  const report = await openMenu(page, "Group network report");
  await expect(report.getByRole("menuitem")).toHaveText(["Open in Moodle"]);
  await expect(report.getByRole("separator")).toHaveCount(0);
  await page.keyboard.press("Escape");

  const graph = await openMenu(page, "Graph traversal");
  await expect(graph.getByRole("menuitem")).toHaveText(["Open in Moodle"]);
  await graph.getByRole("menuitem", { name: "Open in Moodle", exact: true }).click();
  await expect.poll(() => desktop.evaluate(({ shell }) => Reflect.get(shell, "testOpenedUrl")))
    .toBe(`${schoolOrigin}/mod/assign/view.php?id=1011`);
  await expect(graph).toBeHidden();
});

test("the keyboard opens the Home assignment menu, moves through it and marks the assignment", async ({
  page, backendHandler, schoolHandler,
}) => {
  schoolHandler.respond = fakeAssignmentSchool();
  const tigerSync = fakeTigerSync();
  backendHandler.respond = tigerSync.respond;
  await signInToSchool(page);
  await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);

  await assignmentRow(page, "Graph traversal").focus();
  await page.keyboard.press("Shift+F10");
  const menu = page.getByRole("menu", { name: "Graph traversal", exact: true });
  await expect(menu.getByRole("menuitem", { name: "Open in Moodle", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitem", { name: "Ignore", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");

  await expect(menu).toBeHidden();
  await expect.poll(() => tigerSync.sent).toEqual([{ id: 11, mark: "archived" }]);
  await expect(upcomingAssignments(page).getByText("No incomplete assignments", { exact: true })).toBeVisible();
});

test("a mark that fails to save says so and leaves the Home assignment where it was", async ({
  desktop, page, backendHandler, schoolHandler,
}) => {
  schoolHandler.respond = fakeAssignmentSchool();
  backendHandler.respond = fakeTeachingTerm;
  await signInToSchool(page);
  await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);
  await desktop.evaluate(({ ipcMain }, channel) => {
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, () => { throw new Error("Disk full"); });
  }, IPC_CHANNELS.setAssignmentPersonalMark);

  await (await openMenu(page, "Graph traversal")).getByRole("menuitem", { name: "Mark complete", exact: true }).click();
  await expect(upcomingAssignments(page).getByRole("alert")).toHaveText("Save failed");
  await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);
});
