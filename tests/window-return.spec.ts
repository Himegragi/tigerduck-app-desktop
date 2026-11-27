import type { Page } from "@playwright/test";
import type { RequestListener } from "node:http";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { openFromMore } from "./fixtures/navigation";
import { withFakeTigerDuckLogin } from "./fixtures/school-login";
import { signInToSchool } from "./fixtures/sign-in";
import { quiet, switchAwayAndBack } from "./fixtures/window-return";

test.use({ systemLanguages: ["en-US"] });

const startTime = new Date("2026-07-01T10:00:00Z");

async function signInAndOpenAssignments(page: Page) {
  await expect(await signInToSchool(page)).toHaveCount(0);
  await openFromMore(page, "Assignments");
  await page.getByRole("group", { name: "Assignment filter" }).getByRole("button", { name: "All", exact: true }).click();
}

function fakeTigerSync(
  state: { revision: number; phoneMark?: string; holdRevision?: Promise<void> },
  requests: { at: number; path: string }[],
) {
  return withFakeTigerDuckLogin(async (request, response) => {
    const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    const reply = (status: number, body: unknown) =>
      response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    if (path.startsWith("/v4/sync") || path.endsWith("/preferences")) requests.push({ at: Date.now(), path });
    if (path.endsWith("/preferences")) return reply(200, {});
    if (path === "/v4/sync/revision") {
      await state.holdRevision;
      return reply(200, { revision: state.revision });
    }
    if (path === "/v4/sync") return reply(409, { error: "sync_revision_expired" });
    if (path === "/v4/sync/full") return reply(200, {
      current_revision: state.revision,
      courses: [],
      course_overrides: [],
      assignments: [],
      assignment_overrides: state.phoneMark ? [{ moodle_assignment_id: 11, local_status: state.phoneMark }] : [],
    });
    if (path === "/v4/sync/assignments/upload") return reply(200, { upserted: 1 });
    return (fakeTeachingTerm as RequestListener)(request, response);
  });
}

test("returning to the window shows a mark another device just made", async ({
  page, backendHandler, schoolHandler,
}) => {
  await page.clock.install({ time: startTime });
  await page.clock.pauseAt(startTime.getTime() + 1_000);
  schoolHandler.respond = fakeAssignmentSchool({ reportSubmitted: false });
  const state: { revision: number; phoneMark?: string } = { revision: 1 };
  const requests: { at: number; path: string }[] = [];
  backendHandler.respond = fakeTigerSync(state, requests);
  await signInAndOpenAssignments(page);
  const graph = page.getByRole("listitem").filter({ hasText: "Graph traversal" });
  await expect(graph.getByRole("button", { name: "Mark complete", exact: true })).toBeVisible();
  await quiet(requests);

  state.revision = 2;
  state.phoneMark = "locally_completed";
  await page.clock.fastForward(10_000);
  await switchAwayAndBack(page);

  await expect(graph.getByRole("button", { name: "Undo mark as complete", exact: true })).toBeVisible();
  expect(requests.map(({ path }) => path)).toContain("/v4/sync/revision");
});

test("one return to the window checks TigerSync once", async ({
  page, desktop, backendHandler, schoolHandler,
}) => {
  await page.clock.install({ time: startTime });
  await page.clock.pauseAt(startTime.getTime() + 1_000);
  schoolHandler.respond = fakeAssignmentSchool({ reportSubmitted: false });
  const requests: { at: number; path: string }[] = [];
  backendHandler.respond = fakeTigerSync({ revision: 1 }, requests);
  await signInAndOpenAssignments(page);
  await expect(page.getByRole("listitem").filter({ hasText: "Graph traversal" })).toBeVisible();
  await quiet(requests);
  const checks = () => requests.filter(({ path }) => path === "/v4/sync/revision").length;
  const start = checks();
  await page.clock.fastForward(10_000);
  await switchAwayAndBack(page);
  await expect.poll(checks).toBeGreaterThan(start);
  await quiet(requests);
  const oneCheck = checks() - start;

  // The operating system tells both the main process and the page when the window gets focus.
  await page.clock.fastForward(10_000);
  await desktop.evaluate(({ BrowserWindow }) => {
    for (const window of BrowserWindow.getAllWindows()) window.webContents.emit("focus");
  });
  await switchAwayAndBack(page);
  await expect.poll(checks).toBeGreaterThan(start + oneCheck);
  await quiet(requests);
  expect(checks()).toBe(start + 2 * oneCheck);
});

test("switching back and forth quickly checks TigerSync once every 10 seconds", async ({
  page, backendHandler, schoolHandler,
}) => {
  // Several 1.5-second idle windows of real time add up under load.
  test.slow();
  await page.clock.install({ time: startTime });
  await page.clock.pauseAt(startTime.getTime() + 1_000);
  schoolHandler.respond = fakeAssignmentSchool({ reportSubmitted: false });
  const state: { revision: number; holdRevision?: Promise<void> } = { revision: 1 };
  const requests: { at: number; path: string }[] = [];
  backendHandler.respond = fakeTigerSync(state, requests);
  await signInAndOpenAssignments(page);
  await expect(page.getByRole("listitem").filter({ hasText: "Graph traversal" })).toBeVisible();
  await quiet(requests);
  const checks = () => requests.filter(({ path }) => path === "/v4/sync/revision").length;
  const expectChecks = async (count: number) => {
    await expect.poll(checks).toBe(count);
    await quiet(requests);
    expect(checks()).toBe(count);
  };

  await page.clock.fastForward(10_000);
  const start = checks();
  await switchAwayAndBack(page);
  await expect.poll(checks).toBeGreaterThan(start);
  await quiet(requests);
  const oneCheck = checks() - start;

  // Switching again while a check is still running starts no second check.
  await page.clock.fastForward(10_000);
  let release!: () => void;
  state.holdRevision = new Promise((resolve) => { release = resolve; });
  await switchAwayAndBack(page);
  await expect.poll(checks).toBeGreaterThan(start + oneCheck);
  await switchAwayAndBack(page, 5);
  release();
  await expectChecks(start + 2 * oneCheck);
  await page.clock.fastForward(10_000);
  await expectChecks(start + 2 * oneCheck);

  // Returns within 10 seconds of the last check wait until those 10 seconds pass.
  await switchAwayAndBack(page);
  await expectChecks(start + 3 * oneCheck);
  await page.clock.fastForward(1_000);
  await switchAwayAndBack(page, 5);
  await page.clock.fastForward(8_000);
  await expectChecks(start + 3 * oneCheck);
  await page.clock.fastForward(1_000);
  await expectChecks(start + 4 * oneCheck);
});

test("returning to the window refreshes Moodle assignments at most once a minute", async ({
  page, backendHandler, schoolHandler,
}) => {
  // Several 1.5-second idle windows of real time add up under load.
  test.slow();
  await page.clock.install({ time: startTime });
  await page.clock.pauseAt(startTime.getTime() + 1_000);
  const moodleRequests: { at: number }[] = [];
  let moodle = fakeAssignmentSchool();
  schoolHandler.respond = (request, response) => {
    if (request.url?.startsWith("/webservice/")) moodleRequests.push({ at: Date.now() });
    return moodle(request, response);
  };
  backendHandler.respond = fakeTeachingTerm;
  await signInAndOpenAssignments(page);
  await expect(page.getByRole("button", { name: "Group network report", exact: true })).toBeVisible();
  await quiet(moodleRequests);
  const fetched = moodleRequests.length;

  moodle = fakeAssignmentSchool({ reportTitle: "Revised network report" });
  await page.clock.fastForward(30_000);
  await switchAwayAndBack(page);
  await quiet(moodleRequests);
  expect(moodleRequests).toHaveLength(fetched);
  await expect(page.getByRole("button", { name: "Group network report", exact: true })).toBeVisible();

  await page.clock.fastForward(30_000);
  await switchAwayAndBack(page);
  await expect(page.getByRole("button", { name: "Revised network report", exact: true })).toBeVisible();
  await quiet(moodleRequests);

  // A failed attempt on return also waits a minute before the next one.
  moodle = (_request, response) => response.writeHead(503).end();
  await page.clock.fastForward(60_000);
  const beforeFailure = moodleRequests.length;
  await switchAwayAndBack(page);
  await expect.poll(() => moodleRequests.length).toBeGreaterThan(beforeFailure);
  await quiet(moodleRequests);
  const afterFailure = moodleRequests.length;
  moodle = fakeAssignmentSchool({ reportTitle: "Final network report" });
  await page.clock.fastForward(30_000);
  await switchAwayAndBack(page);
  await quiet(moodleRequests);
  expect(moodleRequests).toHaveLength(afterFailure);
  await page.clock.fastForward(30_000);
  await switchAwayAndBack(page);
  await expect(page.getByRole("button", { name: "Final network report", exact: true })).toBeVisible();
});
