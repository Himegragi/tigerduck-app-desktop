import type { Page } from "@playwright/test";
import type { RequestListener } from "node:http";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { withFakeTigerDuckLogin } from "./fixtures/school-login";
import { signInToSchool } from "./fixtures/sign-in";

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
  return { respond, sent };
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
