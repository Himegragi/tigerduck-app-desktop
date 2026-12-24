import type { Page } from "@playwright/test";
import type { RequestListener } from "node:http";
import { withDesktop } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";
import { fakePassword, fakeSchoolLogin, fakeStudentId, withFakeTigerDuckLogin } from "./fixtures/school-login";
import { openSettings, signOutInSettings } from "./fixtures/settings";
import { loginScreen, signInToSchool } from "./fixtures/sign-in";
import { fakeTimetable } from "./fixtures/timetable";

test.use({ systemLanguages: ["en-US"] });

// Records what reaches TigerSync, in order: each device-preferences report as `preferences:<on|off>`
// and every other TigerSync request as `<method> <path>`.
function recordTigerSync(events: string[]): RequestListener {
  return withFakeTigerDuckLogin(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const reply = (status: number, value: unknown) =>
      response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
    if (url.pathname.endsWith("/preferences")) {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      const { cloud_sync_enabled: enabled } = JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown>;
      events.push(`preferences:${enabled ? "on" : "off"}`);
      return reply(200, {});
    }
    if (!url.pathname.startsWith("/v4/sync")) return reply(404, {});
    events.push(`${request.method} ${url.pathname}`);
    if (url.pathname === "/v4/sync/revision") return reply(200, { revision: 1 });
    if (url.pathname === "/v4/sync/full") return reply(200, {
      current_revision: 1, courses: [], course_overrides: [], assignments: [], assignment_overrides: [],
    });
    return reply(404, {});
  });
}

const isSyncRequest = (event: string) => event.startsWith("GET /v4/sync");

// Refreshing a page is one of the things that asks TigerSync to sync.
async function refreshClassTable(page: Page) {
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  const refresh = page.getByRole("button", { name: "Refresh", exact: true });
  await expect(refresh).toBeEnabled();
  await refresh.click();
}

test("signing in with Enable TigerSync off keeps TigerSync from syncing until it is turned on", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeSchoolLogin();
  const events: string[] = [];
  backendHandler.respond = recordTigerSync(events);

  const login = await loginScreen(page);
  const toggle = login.getByRole("switch", { name: "Enable TigerSync", exact: true });
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await expect(await signInToSchool(page)).toHaveCount(0);

  await refreshClassTable(page);
  await expect.poll(() => events).toContain("preferences:off");
  const settings = await openSettings(desktop, page, "tigersync");
  const master = settings.getByRole("switch", { name: "Sync course information" });
  await expect(master).not.toBeChecked();

  await master.click();
  await expect.poll(() => events.some(isSyncRequest)).toBe(true);
  const turnedOn = events.indexOf("preferences:on");
  expect(turnedOn).toBeGreaterThan(-1);
  expect(events.slice(0, turnedOn).every((event) => event === "preferences:off")).toBe(true);
});

test("signing in with Enable TigerSync on syncs as usual", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeSchoolLogin();
  const events: string[] = [];
  backendHandler.respond = recordTigerSync(events);

  const login = await loginScreen(page);
  await expect(login.getByRole("switch", { name: "Enable TigerSync", exact: true })).toBeChecked();
  await expect(login.getByRole("switch", { name: "Enable TigerSync", exact: true })).toHaveAccessibleDescription(
    "TigerSync lets you sync your chosen information across all your devices that have TigerSync turned on. " +
    "Information not enabled for TigerSync stays on this device only.",
  );
  await expect(await signInToSchool(page)).toHaveCount(0);

  await refreshClassTable(page);
  await expect.poll(() => events.some(isSyncRequest)).toBe(true);
  expect(events).not.toContain("preferences:off");
  const settings = await openSettings(desktop, page, "tigersync");
  await expect(settings.getByRole("switch", { name: "Sync course information" })).toBeChecked();
});

test("Check server status opens the TigerDuck status page in the browser", async ({ desktop, page }) => {
  await desktop.evaluate(({ shell }) => {
    shell.openExternal = async (url) => {
      Reflect.set(shell, "testBrowserNavigation", url);
    };
  });
  const login = await loginScreen(page);
  await login.getByRole("button", { name: "Check server status", exact: true }).click();
  await expect.poll(() => desktop.evaluate(({ shell }) => Reflect.get(shell, "testBrowserNavigation")))
    .toBe("https://status.tigerduck.app/");
  await expect(login).toBeVisible();
});

// Like the Mac app's sign-out (SignOutPlan.school), signing out turns TigerSync off for the next
// sign-in. The switch remembers the student's choice across restarts, as Mac's setting does.
test("signing out turns Enable TigerSync off for the next sign-in, also after a restart", async ({
  backendOrigin, schoolHandler, schoolOrigin,
}, testInfo) => {
  schoolHandler.respond = fakeSchoolLogin();
  const options = { systemLanguages: ["en-US"], testEndpoints: { backend: backendOrigin, school: schoolOrigin } };
  const tigerSyncSwitch = async (page: Page) =>
    (await loginScreen(page)).getByRole("switch", { name: "Enable TigerSync", exact: true });

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(await tigerSyncSwitch(page)).toBeChecked();
    await expect(await signInToSchool(page)).toHaveCount(0);
    await signOutInSettings(desktop, page);
    await expect(await tigerSyncSwitch(page)).not.toBeChecked();
  }, testInfo, options);

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    const toggle = await tigerSyncSwitch(page);
    await expect(toggle).not.toBeChecked();
    await toggle.check();
  }, testInfo, options);

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(await tigerSyncSwitch(page)).toBeChecked();
  }, testInfo, options);
});

// SchoolLoginScreen asks the main process about the account before it sends the sign-in. The switch
// stays usable meanwhile, and what it shows when the request leaves is what counts.
test("a TigerSync change between pressing Sign in and the request leaving is the one that applies", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeSchoolLogin();
  const events: string[] = [];
  backendHandler.respond = recordTigerSync(events);

  const login = await loginScreen(page);
  const toggle = login.getByRole("switch", { name: "Enable TigerSync", exact: true });
  await expect(toggle).toBeChecked();
  await desktop.evaluate(({ ipcMain }) => {
    const handlers = Reflect.get(ipcMain, "_invokeHandlers") as Map<string, (...args: unknown[]) => unknown>;
    const answer = handlers.get("school:get-student-id")!;
    handlers.set("school:get-student-id", async (...args) => {
      await new Promise<void>((resolve) => { Reflect.set(globalThis, "releaseStudentId", resolve); });
      handlers.set("school:get-student-id", answer);
      return answer(...args);
    });
  });
  await signInToSchool(page);
  await expect.poll(() => desktop.evaluate(() => !!Reflect.get(globalThis, "releaseStudentId"))).toBe(true);
  await toggle.uncheck();
  await desktop.evaluate(() => { (Reflect.get(globalThis, "releaseStudentId") as () => void)(); });
  await expect(login).toHaveCount(0);
  expect(await page.evaluate(() => window.tigerDuck.getTigerSyncPreferences())).toMatchObject({ cloud_sync_enabled: false });
});

// MacLoginView draws the switch and its description only for a student who is not signed in yet. A
// sign-in as the same student keeps the setting; another student's signs the first out, which turns it off.
for (const next of ["the same student", "another student"] as const) {
  test(`signing in again as ${next} shows no TigerSync switch and leaves the setting as Mac would`, async ({
    backendOrigin, backendHandler, schoolHandler, schoolOrigin,
  }, testInfo) => {
    const other = "OTHER-STUDENT";
    const events: string[] = [];
    backendHandler.respond = recordTigerSync(events);
    let school = fakeTimetable("Software Engineering");
    schoolHandler.respond = (request, response) => school(request, response);
    const preferences = (page: Page) => page.evaluate(() => window.tigerDuck.getTigerSyncPreferences());

    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      const login = await loginScreen(page);
      // The same student: the switch is left off, then TigerSync is turned on in Settings. Another
      // student: the switch is left on, which the sign-out has to beat.
      if (next === "the same student") await login.getByRole("switch", { name: "Enable TigerSync", exact: true }).uncheck();
      await expect(await signInToSchool(page)).toHaveCount(0);
      if (next === "the same student") {
        const settings = await openSettings(desktop, page, "tigersync");
        await settings.getByRole("switch", { name: "Sync course information" }).click();
      }
      await expect.poll(async () => (await preferences(page)).cloud_sync_enabled).toBe(true);
      // Course selection expires, so "Sign in again" opens the sign-in screen for a signed-in student.
      await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
      await expect(page.getByRole("table", { name: "Class table" })).toBeVisible();
      school = fakeTimetable("Software Engineering", {
        selectionCookie: "selection=renewed", studentIds: [fakeStudentId, other],
      });
      await page.getByRole("button", { name: "Refresh", exact: true }).click();
      await page.getByRole("alert").filter({ hasText: "Session expired" })
        .getByRole("button", { name: "Sign in again", exact: true }).click();
      const again = await loginScreen(page);
      await expect(again.getByLabel("Student ID", { exact: true })).toHaveValue(fakeStudentId);
      await expect(again.getByRole("switch")).toHaveCount(0);
      await expect(again.getByText("TigerSync lets you sync", { exact: false })).toHaveCount(0);

      await signInToSchool(page, next === "another student" ? { studentId: other } : {});
      const confirm = page.getByRole("alertdialog");
      if (next === "another student") await confirm.or(page.getByRole("navigation")).first().waitFor();
      if (await confirm.isVisible()) await confirm.getByRole("button", { name: "Change", exact: true }).click();
      await expect(again).toHaveCount(0);
      expect((await preferences(page)).cloud_sync_enabled).toBe(next === "the same student");
    }, testInfo, {
      systemLanguages: ["en-US"],
      testEndpoints: { school: schoolOrigin, backend: backendOrigin },
      testKeystore: "unavailable",
    });
  });
}

// Signing in as another student signs the first one out before the new password is posted
// (SchoolAccountSignIn.login), which turns TigerSync off (SignOutPlan.swift, clearMemoryState). With no
// stored account left, MacLoginView draws the switch again while that sign-in is still under way.
for (const outcome of ["left alone", "turned on", "refused"] as const) {
  test(`another student's sign-in shows the TigerSync switch once the first is signed out: ${outcome}`, async ({
    backendOrigin, backendHandler, schoolHandler, schoolOrigin,
  }, testInfo) => {
    const other = "OTHER-STUDENT";
    const typed = outcome === "refused" ? "mistyped" : fakePassword;
    backendHandler.respond = recordTigerSync([]);
    let school = fakeTimetable("Software Engineering");
    let holding = false;
    const held: (() => void)[] = [];
    schoolHandler.respond = (request, response) => {
      if (holding && request.method === "POST" && request.url?.startsWith("/account/login")) {
        held.push(() => school(request, response));
      } else school(request, response);
    };

    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      // The first student leaves TigerSync on, which the sign-out has to beat.
      await expect(await signInToSchool(page)).toHaveCount(0);
      await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
      await expect(page.getByRole("table", { name: "Class table" })).toBeVisible();
      school = fakeTimetable("Software Engineering", {
        selectionCookie: "selection=renewed", studentIds: [fakeStudentId, other],
      });
      await page.getByRole("button", { name: "Refresh", exact: true }).click();
      await page.getByRole("alert").filter({ hasText: "Session expired" })
        .getByRole("button", { name: "Sign in again", exact: true }).click();
      const login = await loginScreen(page);
      const toggle = login.getByRole("switch", { name: "Enable TigerSync", exact: true });
      const studentId = login.getByLabel("Student ID", { exact: true });
      const password = login.getByLabel("Password", { exact: true });
      await expect(toggle).toHaveCount(0);

      holding = true;
      await signInToSchool(page, { studentId: other, password: typed });
      const confirm = page.getByRole("alertdialog");
      await expect.poll(async () => held.length > 0 || await confirm.isVisible()).toBe(true);
      if (await confirm.isVisible()) await confirm.getByRole("button", { name: "Change", exact: true }).click();
      await expect.poll(() => held.length).toBe(1);

      // The first student is gone, the new password unanswered.
      await expect(toggle).not.toBeChecked();
      await expect(toggle).toHaveAccessibleDescription(/^TigerSync lets you sync/);
      await expect(login.getByRole("button", { name: "Signing in…" })).toBeDisabled();
      await expect(page.getByRole("navigation")).toHaveCount(0);
      await expect(studentId).toHaveValue(other);
      await expect(password).toHaveValue(typed);
      // The screen is not drawn anew, which would move the focus to the student ID.
      await expect(studentId).not.toBeFocused();
      if (outcome === "turned on") await toggle.check();

      holding = false;
      held.shift()!();
      if (outcome === "refused") {
        await expect(login.getByRole("alert")).toBeVisible();
        await expect(toggle).not.toBeChecked();
        await expect(studentId).toHaveValue(other);
        await expect(password).toHaveValue(typed);
        expect(await page.evaluate(() => window.tigerDuck.getSchoolStudentId())).toBeNull();
      } else {
        await expect(login).toHaveCount(0);
        expect(await page.evaluate(() => window.tigerDuck.getSchoolStudentId())).toBe(other);
        expect(await page.evaluate(() => window.tigerDuck.getTigerSyncPreferences()))
          .toMatchObject({ cloud_sync_enabled: outcome === "turned on" });
      }
    }, testInfo, {
      systemLanguages: ["en-US"],
      testEndpoints: { school: schoolOrigin, backend: backendOrigin },
      testKeystore: "unavailable",
    });
  });
}
