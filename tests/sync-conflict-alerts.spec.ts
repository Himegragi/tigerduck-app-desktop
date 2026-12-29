import type { Page } from "@playwright/test";
import type { RequestListener } from "node:http";
import { withDesktop } from "./fixtures/electron";
import { advanceMainClock } from "./fixtures/main-clock";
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

/** A TigerSync server holding the marks another device made, recording every mark this device sends. */
function fakeTigerSync(phoneMarks: Map<number, string>) {
  const sent: Array<{ id: number; mark: string }> = [];
  const full: { requests: number; failures: (number | "disconnect")[]; hold?: Promise<void> } = {
    requests: 0, failures: [],
  };
  let revision = 1;
  const respond: RequestListener = withFakeTigerDuckLogin(async (request, response) => {
    const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    const reply = (status: number, body: unknown) =>
      response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    if (path.endsWith("/preferences")) return reply(200, {});
    if (path === "/v4/sync/revision") return reply(200, { revision });
    if (path === "/v4/sync") return reply(409, { error: "sync_revision_expired" });
    if (path === "/v4/sync/full") {
      full.requests++;
      await full.hold;
      const failure = full.failures.shift();
      if (failure === "disconnect") {
        response.writeHead(200, { "content-type": "application/json", "content-length": 200 });
        return response.write('{"current_revision":', () => response.destroy());
      }
      if (failure) return reply(failure, { error: "fixture_unavailable" });
      return reply(200, {
        current_revision: revision,
        courses: [],
        course_overrides: [],
        assignments: [],
        assignment_overrides: [...phoneMarks].map(([id, mark]) => ({ moodle_assignment_id: id, local_status: mark })),
      });
    }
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
  return { respond, sent, full, changeOnPhone };
}

test("a lost full TigerSync response retries the read and manual refresh applies the other device's change", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  schoolHandler.respond = fakeAssignmentSchool();
  const tigerSync = fakeTigerSync(new Map([[11, "archived"]]));
  backendHandler.respond = tigerSync.respond;
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await signInToSchool(page);
    await assignmentFilter(page, "Ignored").click();
    const refresh = page.getByRole("button", { name: "Refresh", exact: true });
    const progress = page.getByRole("status", { name: "Sync status", exact: true });
    const alert = page.getByRole("alertdialog", { name: "Sync Conflict", exact: true });
    await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);
    await expect(refresh).toBeEnabled();

    const baseline = tigerSync.full.requests;
    tigerSync.changeOnPhone(11, "none");
    tigerSync.full.failures.push("disconnect", 503);
    await refresh.click();
    await expect.poll(() => tigerSync.full.requests).toBeGreaterThan(baseline);
    await expect(progress).toHaveAccessibleDescription("Syncing…");
    await expect(refresh).toBeEnabled();
    await expect(alert).toBeHidden();
    await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);
    expect(tigerSync.full.requests).toBe(baseline + 1);
    expect(tigerSync.sent).toEqual([]);

    await advanceMainClock(desktop, 999);
    expect(tigerSync.full.requests).toBe(baseline + 1);
    await advanceMainClock(desktop, 1);
    await expect.poll(() => tigerSync.full.requests).toBe(baseline + 2);
    await expect(refresh).toBeEnabled();
    await refresh.click();
    await expect.poll(() => tigerSync.full.requests).toBe(baseline + 3);
    await expect(alert).toBeHidden();
    await expect(assignmentFilter(page, "All")).toHaveAttribute("aria-pressed", "true");
    expect(tigerSync.sent).toEqual([]);
  }, testInfo, { ...desktopOptions, mainClockStartsAt: Date.UTC(2026, 2, 2) });
});

for (const hold of ["neither", "course", "moodle"] as const) test(`TigerSync reports failure after its last full read and does not retry authorization refusal (${hold} held)`, async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  const school = fakeAssignmentSchool();
  let probing = false, held = 0;
  const release = Promise.withResolvers<void>();
  schoolHandler.respond = async (request, response) => {
    if (probing && ((hold === "course" && request.url?.startsWith("/ChooseList/D01/D01")) ||
        (hold === "moodle" && request.url?.startsWith("/webservice/rest/server.php")))) {
      held++;
      await release.promise;
    }
    return school(request, response);
  };
  const tigerSync = fakeTigerSync(new Map([[11, "archived"]]));
  backendHandler.respond = tigerSync.respond;
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await signInToSchool(page);
    await assignmentFilter(page, "Ignored").click();
    const refresh = page.getByRole("button", { name: "Refresh", exact: true });
    const status = page.getByRole("button", { name: "Sync status", exact: true });
    const progress = page.getByRole("status", { name: "Sync status", exact: true });
    await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);
    await expect(refresh).toBeEnabled();

    const baseline = tigerSync.full.requests;
    tigerSync.changeOnPhone(11, "locally_completed");
    tigerSync.full.failures.push(503, 503, 503, 503);
    await refresh.click();
    const finalResponse = Promise.withResolvers<void>();
    try {
      for (const [index, delay] of [1000, 3000, 5000].entries()) {
        await expect.poll(() => tigerSync.full.requests).toBe(baseline + 1 + index);
        await expect(progress).toHaveAccessibleDescription("Syncing…");
        await expect(status).toHaveCount(0);
        await expect(refresh).toBeEnabled();
        await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);
        await advanceMainClock(desktop, delay - 1);
        expect(tigerSync.full.requests).toBe(baseline + 1 + index);
        if (delay === 5000) tigerSync.full.hold = finalResponse.promise;
        await advanceMainClock(desktop, 1);
      }
      await expect.poll(() => tigerSync.full.requests).toBe(baseline + 4);
      await expect(progress).toHaveAccessibleDescription("Syncing…");
      await expect(refresh).toBeDisabled();
    } finally {
      tigerSync.full.hold = undefined;
      finalResponse.resolve();
    }
    await expect(status).toHaveAccessibleDescription("Failed");
    await expect(progress).toHaveCount(0);
    await status.click();
    const details = page.getByRole("group", { name: "Sync status" });
    const tigerSyncRow = details.getByRole("term").filter({ hasText: /^TigerSync$/ }).locator("..");
    await expect(tigerSyncRow.getByRole("definition")).toHaveText("Failed");
    await page.keyboard.press("Escape");
    await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);

    const alert = page.getByRole("alertdialog", { name: "Sync Conflict", exact: true });
    let focus = 0;
    await page.exposeFunction("observeFocus", () => { focus++; });
    await page.evaluate(() => window.addEventListener("focus", () => Reflect.get(window, "observeFocus")()));
    const focusBefore = focus;
    probing = true;
    tigerSync.full.failures.push(403);
    await refresh.click();
    await expect.poll(() => tigerSync.full.requests).toBe(baseline + 5);
    if (hold !== "neither") await expect.poll(() => held).toBeGreaterThan(0);
    release.resolve();
    await expect(status).toHaveAccessibleDescription(/failed/i);
    await expect(alert).toBeHidden();
    await advanceMainClock(desktop, 9000);
    expect(tigerSync.full.requests).toBe(baseline + 5);
    expect(tigerSync.sent).toEqual([]);
    expect(focus).toBe(focusBefore);
    await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);
  }, testInfo, { ...desktopOptions, mainClockStartsAt: Date.UTC(2026, 2, 2) });
});

for (const equivalent of ["locally_completed", "ignored"]) {
  test(`phone status ${equivalent} agrees with Ignore on Home and when sync resumes`, async ({
    page, backendHandler, schoolHandler,
  }) => {
    schoolHandler.respond = fakeAssignmentSchool();
    const tigerSync = fakeTigerSync(new Map([[11, "archived"]]));
    backendHandler.respond = tigerSync.respond;
    await signInToSchool(page);
    await assignmentFilter(page, "Ignored").click();
    await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);
    await page.evaluate(() => window.tigerDuck.requestTigerSync(true));
    const baseline = tigerSync.full.requests;
    tigerSync.changeOnPhone(11, equivalent);
    await page.evaluate(() => window.tigerDuck.requestTigerSync(true));
    expect(tigerSync.full.requests).toBeGreaterThan(baseline);
    await expect(page.getByRole("alertdialog", { name: "Sync Conflict" })).toHaveCount(0);
    await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);
    const afterPull = tigerSync.full.requests;
    const conflict = await page.evaluate(async () => {
      await window.tigerDuck.setTigerSyncPreferences({ sync_assignments: false });
      await window.tigerDuck.requestTigerSync(true);
      await window.tigerDuck.setTigerSyncPreferences({ sync_assignments: true });
      await window.tigerDuck.requestTigerSync(true);
      await window.tigerDuck.requestTigerSync(true);
      return window.tigerDuck.getTigerSyncConflict();
    });
    expect(tigerSync.full.requests).toBeGreaterThan(afterPull);
    expect(conflict).toBeUndefined();
    await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);
    expect(tigerSync.sent).toEqual([]);
  });
}
