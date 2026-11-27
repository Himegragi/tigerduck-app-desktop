import type { Page } from "@playwright/test";
import type { RequestListener } from "node:http";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { withFakeTigerDuckLogin } from "./fixtures/school-login";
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

/** A TigerSync server holding the marks another device made, recording every mark this device sends. */
function fakeTigerSync(phoneMarks: Map<number, string>) {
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

for (const keepLocal of [false, true]) {
  test(`a mark changed on another device asks on Home, and ${keepLocal ? "Use Local" : "Use Server"} settles it`, async ({
    page, backendHandler, schoolHandler,
  }) => {
    schoolHandler.respond = fakeAssignmentSchool();
    const startTime = new Date("2026-03-02T09:00:00+08:00");
    await page.clock.install({ time: startTime });
    await page.clock.pauseAt(startTime.getTime() + 1_000);
    const tigerSync = fakeTigerSync(new Map([[11, "archived"]]));
    backendHandler.respond = tigerSync.respond;
    await signInToSchool(page);
    await assignmentFilter(page, "Ignored").click();
    await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);

    tigerSync.changeOnPhone(11, "locally_completed");
    // Returning to the window checks TigerSync at most once every 10 seconds.
    await page.clock.fastForward(10_000);
    await switchAwayAndBack(page);

    const alert = page.getByRole("alertdialog", { name: "Sync Conflict", exact: true });
    await expect(alert).toHaveAccessibleDescription(
      "Some items differ between this device and the server: • Assignment: Graph traversal Local: Ignored → Server: Completed",
    );
    await expect(alert.getByText("Some items differ between this device and the server:\n" +
      "• Assignment: Graph traversal\n  Local: Ignored → Server: Completed", { exact: true })).toBeVisible();
    // The choice is the student's: Escape does not close the alert.
    await page.keyboard.press("Escape");
    await expect(alert).toBeVisible();
    await alert.getByRole("button", { name: keepLocal ? "Use Local" : "Use Server", exact: true }).click();
    await expect(alert).toBeHidden();

    if (keepLocal) {
      await expect.poll(() => tigerSync.sent).toEqual([{ id: 11, mark: "archived" }]);
      await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);
    } else {
      await expect(upcomingAssignments(page).getByText("No ignored assignments", { exact: true })).toBeVisible();
      await assignmentFilter(page, "All").click();
      await expect(upcomingAssignments(page).getByRole("button", { name: /^Graph traversal/ })
        .getByText("Mark as complete", { exact: true })).toBeVisible();
      expect(tigerSync.sent).toEqual([]);
    }
  });
}
