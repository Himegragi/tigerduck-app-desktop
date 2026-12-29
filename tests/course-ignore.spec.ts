import { json } from "node:stream/consumers";
import { withDesktop } from "./fixtures/electron";
import { assignmentFilter, assignmentTitles, revisitHome } from "./fixtures/home-assignments";
import { advanceMainClock } from "./fixtures/main-clock";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { fakeTigerDuckSession } from "./fixtures/school-login";
import { openSettings } from "./fixtures/settings";
import { loginScreen, signInToSchool } from "./fixtures/sign-in";
import { fakeEmptyTigerSync } from "./fixtures/tigersync";
import { fakeTimetable } from "./fixtures/timetable";

test.use({ systemLanguages: ["en-US"] });

for (const enabled of [true, false]) {
  test(`ignoring and restoring course assignments with course sync ${enabled ? "enabled" : "disabled"}`, async ({
    page, desktop, schoolHandler, backendHandler,
  }) => {
    const roster = fakeTimetable("Physics", { term: "1142", extraCourses: [
      { courseNo: "CS200001", courseName: "Networks", node: "T1", room: "TR-101" },
    ] });
    const moodle = fakeAssignmentSchool({ reportSubmitted: false });
    schoolHandler.respond = (req, res) => req.url?.startsWith("/webservice/") ? moodle(req, res) : roster(req, res);
    const patches: unknown[] = [];
    let syncCourses = true;
    let revisions = 0;
    let settingsReads = 0;
    const server = fakeEmptyTigerSync({}, fakeTeachingTerm);
    backendHandler.respond = async (req, res) => {
      const path = decodeURIComponent(new URL(req.url!, "http://localhost").pathname);
      if (path === "/v4/sync/revision") revisions++;
      if (path === "/v4/settings/schedule_display" && req.method === "GET") settingsReads++;
      if (path.endsWith("/preferences") ||
          (req.method === "PATCH" && path === "/v4/sync/courses/client:1142:CS200001/override")) {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk);
        const body = JSON.parse(Buffer.concat(chunks).toString());
        if (path.endsWith("/preferences")) {
          syncCourses = body.sync_courses;
          return res.end("{}");
        }
        patches.push(body);
        return res.end(JSON.stringify({ ignore_assignments: body.ignore_assignments, applied: ["ignore_assignments"] }));
      }
      return server(req, res);
    };
    await signInToSchool(page);
    const nav = page.getByRole("navigation");
    await expect(assignmentTitles(page)).toHaveText(["Graph traversal", "Group network report"]);
    if (!enabled) {
      const settings = await openSettings(desktop, page, "tigersync");
      await settings.getByRole("switch", { name: "Class table" }).click();
      await expect.poll(() => syncCourses).toBe(false);
      await settings.close();
    }
    const tile = page.getByRole("button", { name: /^Networks/ }).first();
    const badge = tile.getByRole("img", { name: "Assignments ignored" });
    for (const ignore of [true, false]) {
      await nav.getByRole("button", { name: "Class table" }).click();
      await tile.click({ button: "right" });
      const action = page.getByRole("menuitem", { name: ignore ? "Ignore assignments" : "Stop ignoring assignments" });
      await expect(action).toBeVisible();
      await action.click();
      if (ignore) await expect(badge).toBeVisible();
      else await expect(badge).toHaveCount(0);
      await nav.getByRole("button", { name: "Home", exact: true }).click();
      await expect(assignmentTitles(page)).toHaveText(ignore ? ["Graph traversal"] : ["Graph traversal", "Group network report"]);
      if (enabled) await expect.poll(() => patches.at(-1)).toEqual({ ignore_assignments: ignore, age_ms: expect.any(Number) });
      else {
        // Display settings still sync when the class table and its assignments are paused.
        const before = { settingsReads, revisions };
        await page.getByRole("button", { name: "Refresh", exact: true }).click();
        await expect.poll(() => settingsReads).toBeGreaterThan(before.settingsReads);
        await page.evaluate(() => window.tigerDuck.requestTigerSync(true));
        expect(revisions).toBe(before.revisions);
        expect(patches).toEqual([]);
      }
    }
  });
}

for (const revoked of [false, true]) {
  test(`after a refresh outage, individual and course ignores ${revoked ? "clear on revocation" : "sync once on recovery"}`, async ({
    desktopOptions, schoolHandler, backendHandler,
  }, testInfo) => {
    const roster = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
    const moodle = fakeAssignmentSchool({ reportSubmitted: false });
    schoolHandler.respond = (req, res) => req.url?.startsWith("/webservice/") ? moodle(req, res) : roster(req, res);
    const backend = fakeEmptyTigerSync({}, fakeTeachingTerm);
    const writes: unknown[] = [];
    let refreshes = 0;
    let revisions = 0;
    backendHandler.respond = async (req, res) => {
      const path = decodeURIComponent(new URL(req.url!, "http://localhost").pathname);
      if (path === "/v4/auth/refresh") {
        req.resume();
        if (++refreshes === 1) return res.writeHead(503).end();
        if (revoked) return res.writeHead(401).end(JSON.stringify({ error: "session_revoked" }));
        return res.end(JSON.stringify({ ...fakeTigerDuckSession, refresh_token: "renewed" }));
      }
      if (path === "/v4/sync/revision") revisions++;
      if (req.method === "PATCH" && path.endsWith("/override")) {
        writes.push({ path, body: await json(req) });
        return res.end(JSON.stringify(path.includes("/courses/")
          ? { ignore_assignments: true, applied: ["ignore_assignments"] }
          : { local_status: "archived", applied: true }));
      }
      return backend(req, res);
    };

    await withDesktop(async desktop => {
      const page = await desktop.firstWindow();
      const sync = () => page.evaluate(async () => (await window.tigerDuck.getSyncStatus()).services.tigerSync);
      const titles = ["Graph traversal", "Group network report"];
      await expect(await signInToSchool(page)).toHaveCount(0);
      await expect(assignmentTitles(page)).toHaveText(titles);
      await expect.poll(sync).toMatchObject({ state: "ok", syncing: false });
      await advanceMainClock(desktop, 3_600_000);
      await expect.poll(() => refreshes).toBe(1);
      await expect.poll(sync).toMatchObject({ state: "failed", syncing: false });
      await page.evaluate(async () => {
        await window.tigerDuck.setAssignmentPersonalMark(11, "archived");
        await window.tigerDuck.saveCourseOverride("1142", "CS200001", { ignoreAssignments: true });
        await window.tigerDuck.requestTigerSync(true);
      });
      await revisitHome(page);
      await assignmentFilter(page, "Ignored").click();
      await expect(assignmentTitles(page)).toHaveText(titles);
      await expect.poll(sync).toMatchObject({ state: "failed", syncing: false });
      expect(writes).toEqual([]);
      await advanceMainClock(desktop, 60_000);
      await expect.poll(() => refreshes).toBe(2);
      if (revoked) {
        await expect(await loginScreen(page)).toBeVisible();
        await expect(await signInToSchool(page)).toHaveCount(0);
        await assignmentFilter(page, "Incomplete").click();
        await expect(assignmentTitles(page)).toHaveText(titles);
        // Revocation turns off TigerSync. Verify the local clear before resuming cloud reads.
        expect(await page.evaluate(() => window.tigerDuck.getTigerSyncPreferences()))
          .toMatchObject({ cloud_sync_enabled: false });
        await page.evaluate(() => window.tigerDuck.setTigerSyncPreferences({ cloud_sync_enabled: true }));
      }
      await page.evaluate(() => window.tigerDuck.requestTigerSync(true));
      await expect.poll(sync).toMatchObject({ state: "ok", syncing: false });
      expect(writes).toHaveLength(revoked ? 0 : 2);
      const before = revisions;
      await page.evaluate(() => window.tigerDuck.requestTigerSync(true));
      expect(revisions).toBeGreaterThan(before);
      expect(await page.evaluate(() => window.tigerDuck.getTigerSyncConflict())).toBeUndefined();
      await expect(assignmentTitles(page)).toHaveText(titles);
      if (revoked) expect(writes).toEqual([]);
      else {
        expect(writes).toHaveLength(2);
        expect(writes).toEqual(expect.arrayContaining([
          { path: "/v4/sync/assignments/11/override", body: { local_status: "archived", age_ms: expect.any(Number) } },
          { path: "/v4/sync/courses/client:1142:CS200001/override", body: { ignore_assignments: true, age_ms: expect.any(Number) } },
        ]));
      }
    }, testInfo, { ...desktopOptions, testKeystore: "available", mainClockStartsAt: Date.UTC(2026, 2, 2) });
  });
}
