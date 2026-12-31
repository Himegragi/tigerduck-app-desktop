import type { Page } from "@playwright/test";
import { join } from "node:path";
import { json } from "node:stream/consumers";
import { withDesktop } from "./fixtures/electron";
import { assignmentTitles } from "./fixtures/home-assignments";
import { advanceMainClock } from "./fixtures/main-clock";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { fakePassword, fakeSchoolLogin, fakeStudentId } from "./fixtures/school-login";
import { loginScreen } from "./fixtures/sign-in";
import { fakeEmptyTigerSync } from "./fixtures/tigersync";
import { fakeTimetable } from "./fixtures/timetable";

test.use({ systemLanguages: ["en-US"] });

const unavailable = "TigerDuck is temporarily unavailable. You can still check your timetable, Moodle assignments, and your school results in Scores. TigerSync will retry automatically.";
const startsAt = Date.parse("2026-03-01T09:00:00+08:00");

async function signIn(page: Page) {
  await expect(await loginScreen(page)).toBeVisible();
  return page.evaluate(([id, password]) => window.tigerDuck.signInToSchool(id, password, true),
    [fakeStudentId, fakePassword]);
}

async function capture(page: Page, name: string) {
  const directory = process.env.TIGERDUCK_OUTAGE_EVIDENCE;
  if (directory) await page.screenshot({ path: join(directory, name + ".png"), animations: "disabled" });
}

test("a TigerDuck login outage leaves school services available even without a password vault", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  const moodle = fakeAssignmentSchool();
  const school = fakeTimetable("Distributed Systems", { term: "1142", historical: true });
  schoolHandler.respond = (request, response) =>
    request.url?.startsWith("/webservice/") ? moodle(request, response) : school(request, response);
  const backend = fakeEmptyTigerSync({}, fakeTeachingTerm);
  let logins = 0;
  backendHandler.respond = (request, response) => {
    if (request.url !== "/v4/auth/login") return backend(request, response);
    logins++;
    request.resume();
    response.writeHead(503).end();
  };

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    const login = await signIn(page);
    expect(login).toMatchObject({ ok: true, passwordSaved: false, backendError: "backend-unavailable" });
    await expect(page.getByText("Signed in to NTUST SSO", { exact: true })).toBeVisible();
    await expect(page.getByText(/can’t securely save your school password/)).toBeVisible();
    await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);
    const sidebar = page.getByRole("navigation");
    await sidebar.getByRole("button", { name: "Class table", exact: true }).dispatchEvent("click");
    await expect(page.getByRole("table").getByText("Distributed Systems").first()).toBeVisible();
    await sidebar.getByRole("button", { name: "Scores", exact: true }).dispatchEvent("click");
    await expect(page.getByRole("cell", { name: "A", exact: true })).toBeVisible();
    expect(logins).toBe(1);
    await expect(page.getByRole("alert")).toHaveText(unavailable);
  }, testInfo, { ...desktopOptions, testKeystore: "unavailable" });
});

for (const [language, notice, ignored, scores] of [
  ["en-US", unavailable, "Ignored", "Scores"],
  ["zh-TW", "暫時連不上 TigerDuck。你仍可查看課表、Moodle 作業和歷年成績。TigerSync 會自動重試。", "忽略", "歷年成績"],
]) {
  test(`an ignored assignment survives a second login failure and syncs once on recovery (${language})`, async ({
    desktopOptions, schoolHandler, backendHandler,
  }, testInfo) => {
    schoolHandler.respond = fakeAssignmentSchool({ graphDueAt: Math.floor(Date.now() / 1000) + 172_800 });
    const service = fakeEmptyTigerSync({}, fakeTeachingTerm);
    let refusesLogin = true;
    let logins = 0;
    let revisions = 0;
    const changes: unknown[] = [];
    backendHandler.respond = async (request, response) => {
      if (request.url === "/v4/auth/login") {
        logins++;
        if (refusesLogin) {
          request.resume();
          return response.writeHead(503).end();
        }
      }
      if (request.url === "/v4/sync/revision") revisions++;
      if (request.url === "/v4/sync/assignments/11/override" && request.method === "PATCH") {
        changes.push(await json(request));
        return response.writeHead(200).end(JSON.stringify({ local_status: "archived", applied: true }));
      }
      return service(request, response);
    };

    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      const status = () => page.evaluate(() => window.tigerDuck.getSyncStatus());
      const noticeText = page.getByRole("alert");
      expect(await signIn(page)).toMatchObject({ ok: true, passwordSaved: true });
      await expect(page.getByText("Graph traversal", { exact: true })).toBeVisible();
      await expect(page.getByRole("navigation").getByRole("button", { name: scores, exact: true })).toBeVisible();
      await expect(noticeText).toHaveText(notice);
      await page.evaluate(() => window.tigerDuck.setAssignmentPersonalMark(11, "archived"));
      await page.getByRole("button", { name: ignored, exact: true }).dispatchEvent("click");
      const assignment = page.getByText("Graph traversal", { exact: true });
      await expect(assignment).toBeVisible();
      await expect.poll(status).toMatchObject({ syncing: false, device: { signInFailed: true } });
      expect(logins).toBe(1);
      await advanceMainClock(desktop, 300_000);
      await expect.poll(() => logins).toBe(2);
      await expect.poll(status).toMatchObject({ syncing: false, device: { signInFailed: true } });
      await expect(noticeText).toHaveText(notice);
      await expect(assignment).toBeVisible();
      expect(changes).toEqual([]);
      await capture(page, language + "-outage");

      refusesLogin = false;
      await advanceMainClock(desktop, 300_000);
      const synced = { syncing: false, services: { tigerSync: { state: "ok" } } };
      await expect.poll(status).toMatchObject(synced);
      expect(logins).toBe(3);
      expect(changes).toMatchObject([{ local_status: "archived" }]);
      const before = revisions;
      await page.evaluate(() => window.tigerDuck.requestTigerSync(true));
      await expect.poll(status).toMatchObject(synced);
      expect(revisions).toBeGreaterThan(before);
      expect(changes).toHaveLength(1);
      await expect(assignment).toBeVisible();
      await expect(noticeText).toHaveCount(0);
      await capture(page, language + "-recovered");
    }, testInfo, {
      ...desktopOptions, systemLanguages: [language], testKeystore: "available",
      mainClockStartsAt: startsAt,
    });
  });
}

test("confirmed remote revocation removes unsent display choices kept through a refresh outage", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  schoolHandler.respond = fakeAssignmentSchool();
  const service = fakeEmptyTigerSync({}, fakeTeachingTerm);
  let refreshes = 0;
  let holdDisplayRead = false;
  const displayRead = Promise.withResolvers<void>();
  const releaseDisplayRead = Promise.withResolvers<void>();
  backendHandler.respond = async (request, response) => {
    if (holdDisplayRead && request.url === "/v4/settings/schedule_display" && request.method === "GET") {
      displayRead.resolve();
      await releaseDisplayRead.promise;
    }
    if (request.url !== "/v4/auth/refresh") return service(request, response);
    request.resume();
    if (++refreshes === 1) return response.writeHead(503).end();
    response.writeHead(401).end(JSON.stringify({ error: "session_revoked" }));
  };
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    expect(await signIn(page)).toMatchObject({ ok: true, passwordSaved: true });
    const sync = () => page.evaluate(async () => (await window.tigerDuck.getSyncStatus()).services.tigerSync);
    await expect.poll(sync).toMatchObject({ state: "ok", syncing: false });
    holdDisplayRead = true;
    // Home can have a pass running that has already read the choices. This asks for one after it, and
    // then returns at once.
    const inFlight = page.evaluate(() => window.tigerDuck.requestTigerSync());
    try {
      await displayRead.promise;
      await advanceMainClock(desktop, 3_600_000);
      await expect.poll(() => refreshes).toBe(1);
    } finally {
      releaseDisplayRead.resolve();
      await inFlight;
    }
    await expect.poll(sync).toMatchObject({ state: "failed", syncing: false });
    const choices = () => page.evaluate(() => window.tigerDuck.getDeviceSettings());
    await page.evaluate(() => window.tigerDuck.setDeviceSetting("alwaysShowAllPeriods", true));
    await expect.poll(sync).toMatchObject({ state: "failed", syncing: false });
    expect(await choices()).toMatchObject({ alwaysShowAllPeriods: true });
    expect(await page.evaluate(() => window.tigerDuck.getSchoolStudentId())).toBe(fakeStudentId);
    await expect(page.getByRole("alert").filter({ hasText: unavailable })).toBeVisible();

    await advanceMainClock(desktop, 60_000);
    await expect(await loginScreen(page)).toBeVisible();
    expect(refreshes).toBe(2);
    expect(await choices()).toMatchObject({ alwaysShowAllPeriods: false });
    await expect(page.getByText(unavailable)).toHaveCount(0);
  }, testInfo, {
    ...desktopOptions, testKeystore: "available", mainClockStartsAt: startsAt,
  });
});

test("a restart during an outage keeps the pending change for its owner and never sends it for the next student", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  const other = "OTHER-STUDENT";
  const school = fakeTimetable("Distributed Systems", { studentIds: [fakeStudentId, other] });
  const moodle = fakeAssignmentSchool();
  schoolHandler.respond = (request, response) =>
    request.url?.startsWith("/webservice/") ? moodle(request, response) : school(request, response);
  const backend = fakeEmptyTigerSync({}, fakeTeachingTerm);
  let down = true;
  let writes = 0;
  let reads = 0;
  backendHandler.respond = (request, response) => {
    if (request.url === "/v4/settings/schedule_display") {
      if (request.method === "PUT") writes++;
      else reads++;
    }
    if (down) {
      request.resume();
      return response.writeHead(503).end();
    }
    return backend(request, response);
  };
  const options = { ...desktopOptions, testKeystore: "available" as const, mainClockStartsAt: startsAt };
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    expect(await signIn(page)).toMatchObject({ ok: true, passwordSaved: true });
    await expect(page.getByText(unavailable)).toBeVisible();
    await page.evaluate(() => window.tigerDuck.setDeviceSetting("alwaysShowAllPeriods", true));
  }, testInfo, options);
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    const settings = () => page.evaluate(() => window.tigerDuck.getDeviceSettings());
    await expect(page.getByText("Signed in to NTUST SSO")).toBeVisible();
    await expect(page.getByText(unavailable)).toBeVisible();
    expect(await settings()).toMatchObject({ alwaysShowAllPeriods: true });
    expect(reads).toBe(0);
    down = false;
    const switched = await page.evaluate(([id, password]) => window.tigerDuck.signInToSchool(id, password, true),
      [other, fakePassword]);
    expect(switched).toMatchObject({ ok: true, studentId: other });
    await page.evaluate(() => window.tigerDuck.setTigerSyncPreferences({ cloud_sync_enabled: true }));
    await expect.poll(() => reads).toBeGreaterThan(0);
    await expect.poll(() => page.evaluate(async () => (await window.tigerDuck.getSyncStatus()).services.tigerSync))
      .toMatchObject({ state: "ok", syncing: false });
    await expect(page.getByText(unavailable)).toHaveCount(0);
    expect(await settings()).toMatchObject({ alwaysShowAllPeriods: false });
    expect(writes).toBe(0);
  }, testInfo, options);
});

test("a wrong school password stays on the sign-in screen without trying TigerDuck login", async ({
  page, backendHandler, schoolHandler,
}) => {
  schoolHandler.respond = fakeSchoolLogin();
  const backend = fakeEmptyTigerSync();
  let logins = 0;
  backendHandler.respond = (request, response) => {
    if (request.url === "/v4/auth/login") logins++;
    return backend(request, response);
  };
  const login = await loginScreen(page);
  await login.getByLabel("Student ID", { exact: true }).fill(fakeStudentId);
  await login.getByLabel("Password", { exact: true }).fill("incorrect");
  await login.getByRole("button", { name: "Sign in", exact: true }).dispatchEvent("click");
  await expect(login.getByRole("alert")).toHaveText("Sign-in failed. Please verify your account and password.");
  expect(logins).toBe(0);
});
