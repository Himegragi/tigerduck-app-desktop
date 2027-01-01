import type { ElectronApplication, Page, TestInfo } from "@playwright/test";
import { rm, stat } from "node:fs/promises";
import type { RequestListener } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { desktopProfilePath, withDesktop } from "./fixtures/electron";
import { advanceMainClock, mainClockWaits } from "./fixtures/main-clock";
import { expect, test } from "./fixtures/network";
import { fakeSchoolLogin, fakeTigerDuckSession } from "./fixtures/school-login";
import { openSettings } from "./fixtures/settings";
import { loginScreen, signInToSchool } from "./fixtures/sign-in";
import { fakeEmptyTigerSync } from "./fixtures/tigersync";

// #200: while the school's refusal has the app waiting, TigerSync runs on the saved TigerDuck
// sign-in, as Mac's FullSyncRunner does, and the saved password is not posted.

test.use({ systemLanguages: ["en-US"] });

const startsAt = Date.parse("2027-03-01T09:00:00+08:00");
const second = 1000;
const minute = 60 * second;
const hour = 60 * minute;
/** When the launch in `refuseAtLaunch` posts the saved password and is refused. */
const refusedAt = startsAt + minute;

type Options = Parameters<typeof withDesktop>[2];

/** The SSO's words for a wrong account or password, which the app tells from its other refusals. */
const wrongPassword = "帳號或密碼輸入錯誤 Your username or password is incorrect.";

/** A school that can start refusing every password, and counts the posts that carry one. */
function fakeSchool() {
  const accepting = fakeSchoolLogin();
  const refusing = fakeSchoolLogin({ studentIds: [] });
  const school = {
    refuses: false,
    /** What the sign-in page says while refusing. */
    message: wrongPassword,
    /** The course selection has signed the student out, so reading it posts the password again. */
    expired: false,
    passwordPosts: 0,
    respond: ((request, response) => {
      const { pathname } = new URL(request.url ?? "/", "https://school");
      if (request.method === "POST" && pathname === "/account/login") school.passwordPosts += 1;
      if (school.expired && pathname === "/ChooseList/D01/D01") {
        return response.writeHead(302, { location: "https://ssoam2.ntust.edu.tw/account/login?service=courses" }).end();
      }
      if (school.refuses) {
        const end = response.end.bind(response);
        response.end = ((body?: unknown) => end(typeof body === "string"
          ? body.replace("Login rejected", school.message) : body)) as typeof response.end;
      }
      return (school.refuses ? refusing : accepting)(request, response);
    }) as RequestListener,
  };
  return school;
}

/** A TigerDuck backend with nothing synced, which notes what the app asks of it. */
function fakeBackend() {
  const tigerSync = fakeEmptyTigerSync();
  const backend = {
    /** The refresh token no longer signs in. */
    refusesRefresh: false,
    moodleTokens: [] as unknown[],
    refreshes: 0,
    preferences: [] as Record<string, unknown>[],
    syncReads: 0,
    respond: (async (request, response) => {
      const { pathname } = new URL(request.url ?? "/", "http://127.0.0.1");
      const answer = (status: number, value: unknown) =>
        response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
      const body = async () => {
        const chunks: Buffer[] = [];
        for await (const chunk of request) chunks.push(chunk);
        return JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown>;
      };
      if (pathname === "/v4/auth/login") {
        backend.moodleTokens.push((await body()).moodle_token);
        return answer(200, fakeTigerDuckSession);
      }
      if (pathname === "/v4/auth/refresh") {
        await body();
        backend.refreshes += 1;
        if (backend.refusesRefresh) return answer(401, { error: "session_revoked" });
        return answer(200, { ...fakeTigerDuckSession, refresh_token: `renewed-refresh-token-${backend.refreshes}` });
      }
      if (pathname.endsWith("/preferences")) {
        const sent = await body();
        backend.preferences.push(sent);
        return answer(200, sent);
      }
      if (pathname === "/v4/sync/full" || pathname === "/v4/sync/revision") backend.syncReads += 1;
      return tigerSync(request, response);
    }) as RequestListener,
  };
  return backend;
}

/** Signs in once, leaving a saved password, Moodle token and TigerDuck sign-in for later launches. */
async function savePassword(testInfo: TestInfo, options: Options) {
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(await signInToSchool(page)).toHaveCount(0);
    await expectSynced(page);
  }, testInfo, { ...options, mainClockStartsAt: startsAt });
}

/** Waits for the app to schedule its next try of the saved password, `wait` from now. */
async function expectNextTryIn(desktop: ElectronApplication, wait: number) {
  await expect.poll(() => mainClockWaits(desktop)).toContain(wait);
}

/** A launch whose own sign-in with the saved password is refused, which starts a 10 second wait. */
async function refuseAtLaunch(testInfo: TestInfo, options: Options, school: ReturnType<typeof fakeSchool>) {
  school.refuses = true;
  await withDesktop(async (desktop) => {
    await desktop.firstWindow();
    await expectNextTryIn(desktop, 10 * second);
  }, testInfo, { ...options, mainClockStartsAt: refusedAt });
  school.passwordPosts = 0;
}

/** The main window once it has drawn, so that it takes keyboard shortcuts. */
async function launchedPage(desktop: ElectronApplication) {
  const page = await desktop.firstWindow();
  await page.locator("#root > *").first().waitFor({ state: "attached" });
  return page;
}

const tigerSyncStatus = (page: Page) =>
  page.evaluate(async () => (await window.tigerDuck.getSyncStatus()).services.tigerSync.state);

async function expectSynced(page: Page) {
  await expect.poll(() => tigerSyncStatus(page)).toBe("ok");
}

/** Runs another pass to its end, or joins the one running. */
const syncAgain = (page: Page) => page.evaluate(() => window.tigerDuck.requestTigerSync(true));

function statusRow(settings: Page, label: string) {
  return settings.getByRole("region", { name: "TigerSync status" }).getByRole("group", { name: label, exact: true });
}

function setUp(
  handlers: { backendHandler: { respond: RequestListener }; schoolHandler: { respond: RequestListener } },
  desktopOptions: Options,
) {
  const school = fakeSchool();
  const backend = fakeBackend();
  handlers.schoolHandler.respond = school.respond;
  handlers.backendHandler.respond = backend.respond;
  return { school, backend, options: { ...desktopOptions, testKeystore: "available" as const } };
}

test("the launch whose saved password is refused still syncs, and posts it only that once", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  const { school, backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  await savePassword(testInfo, options);
  school.refuses = true;
  school.passwordPosts = 0;
  backend.preferences = [];
  backend.syncReads = 0;

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expectNextTryIn(desktop, 10 * second);
    await expectSynced(page);
    expect(backend.preferences).toHaveLength(1);
    expect(backend.syncReads).toBeGreaterThan(0);
    expect(school.passwordPosts).toBe(1);
  }, testInfo, { ...options, mainClockStartsAt: refusedAt });
});

test("a restart during the wait syncs on the saved TigerDuck sign-in, posting no password", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  const { school, backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  await savePassword(testInfo, options);
  await refuseAtLaunch(testInfo, options, school);
  backend.preferences = [];
  backend.moodleTokens = [];

  await withDesktop(async (desktop) => {
    const page = await launchedPage(desktop);
    await expectSynced(page);
    expect(backend.preferences).toHaveLength(1);
    const settings = await openSettings(desktop, page, "tigersync");
    await expect(statusRow(settings, "Device registration")).toContainText("Complete");
    await expect(statusRow(settings, "Auto sign-in failed")).toHaveCount(0);
    await syncAgain(page);
    expect(await tigerSyncStatus(page)).toBe("ok");
    expect(school.passwordPosts).toBe(0);
    expect(backend.moodleTokens).toEqual([]);
  }, testInfo, { ...options, mainClockStartsAt: refusedAt + 5 * second });
});

test("an expired TigerDuck access token is renewed by its refresh token, not the school password", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  const { school, backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  await savePassword(testInfo, options);
  school.refuses = true;
  school.passwordPosts = 0;
  backend.moodleTokens = [];

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expectNextTryIn(desktop, 10 * second);
    await expectSynced(page);
    expect(backend.refreshes).toBe(1);
    expect(backend.moodleTokens).toEqual([]);
    expect(school.passwordPosts).toBe(1);
  }, testInfo, { ...options, mainClockStartsAt: startsAt + 2 * hour });
});

test("without a TigerDuck sign-in, the saved Moodle token signs in during the wait, posting no password", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  const { school, backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  await savePassword(testInfo, options);
  await refuseAtLaunch(testInfo, options, school);
  await rm(desktopProfilePath(testInfo, "tigerduck-session.json"));
  backend.moodleTokens = [];

  await withDesktop(async (desktop) => {
    const page = await launchedPage(desktop);
    await expectSynced(page);
    expect(backend.moodleTokens).toEqual(["fixture-webservice-token"]);
    expect(school.passwordPosts).toBe(0);
  }, testInfo, { ...options, mainClockStartsAt: refusedAt + 5 * second });
});

for (const { refusal, message, asks } of [
  { refusal: "a wrong password", message: wrongPassword, asks: true },
  // Mac asks only when the school says the password is wrong, not for its other refusals.
  { refusal: "a held account", message: "Your account is locked for 15 minutes.", asks: false },
]) {
  test(`without a TigerDuck or Moodle sign-in after ${refusal}, the sync is skipped and ${asks ? "asks" : "does not ask"} to sign in again`, async ({
    desktopOptions, backendHandler, schoolHandler,
  }, testInfo) => {
    const { school, backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
    await savePassword(testInfo, options);
    school.message = message;
    await refuseAtLaunch(testInfo, options, school);
    await rm(desktopProfilePath(testInfo, "tigerduck-session.json"));
    await rm(desktopProfilePath(testInfo, "moodle-token.json"));
    backend.moodleTokens = [];
    backend.preferences = [];
    backend.syncReads = 0;

    await withDesktop(async (desktop) => {
      const page = await launchedPage(desktop);
      await expectNextTryIn(desktop, 5 * second);
      const settings = await openSettings(desktop, page, "tigersync");
      await expect(statusRow(settings, "Device registration")).toContainText("Not yet done");
      const signInAgain = statusRow(settings, "Auto sign-in failed")
        .getByRole("button", { name: "Sign in again", exact: true });
      if (asks) {
        await expect(signInAgain).toBeVisible();
        await expect(statusRow(settings, "Recent error")).toHaveCount(0);
      } else {
        await expect(statusRow(settings, "Recent error")).toContainText("register: Auto sign-in failed");
        await expect(signInAgain).toHaveCount(0);
      }
      await syncAgain(page);
      // Mac skips this sync, so it neither succeeded nor failed.
      expect(await tigerSyncStatus(page)).toBe("unknown");
      expect(backend.moodleTokens).toEqual([]);
      expect(backend.preferences).toEqual([]);
      expect(backend.syncReads).toBe(0);
      expect(school.passwordPosts).toBe(0);
    }, testInfo, { ...options, mainClockStartsAt: refusedAt + 5 * second });
  });
}

test("a TigerDuck session ended by the time its token is renewed signs out, wait or no wait", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  test.slow(); // Two launches.
  const { school, backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  await savePassword(testInfo, options);
  school.refuses = true;
  backend.refusesRefresh = true;
  backend.moodleTokens = [];

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(await loginScreen(page)).toBeVisible();
    await expect.poll(() => stat(desktopProfilePath(testInfo, "school-credentials.json"))
      .then(() => "kept", () => "deleted")).toBe("deleted");
    expect(backend.moodleTokens).toEqual([]);
  }, testInfo, { ...options, mainClockStartsAt: startsAt + 2 * hour });
});

test("turning course sync and TigerSync off during the wait reaches the backend", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  const { school, backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  await savePassword(testInfo, options);
  await refuseAtLaunch(testInfo, options, school);

  await withDesktop(async (desktop) => {
    const page = await launchedPage(desktop);
    await expectNextTryIn(desktop, 5 * second);
    backend.preferences = [];
    await expect(page.evaluate(() => window.tigerDuck.confirmTigerSyncOff("courses")))
      .resolves.toMatchObject({ sync_courses: false, cloud_sync_enabled: true });
    await expect(page.evaluate(() => window.tigerDuck.confirmTigerSyncOff("tigerSync")))
      .resolves.toMatchObject({ cloud_sync_enabled: false });
    expect(backend.preferences).toContainEqual(expect.objectContaining({ sync_courses: false, cloud_sync_enabled: true }));
    expect(backend.preferences).toContainEqual(expect.objectContaining({ cloud_sync_enabled: false }));
    expect(school.passwordPosts).toBe(0);
  }, testInfo, { ...options, mainClockStartsAt: refusedAt + 5 * second });
});

test("a password refused while the app is open leaves TigerSync syncing, with no further post", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  const { school, backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(await signInToSchool(page)).toHaveCount(0);
    await expectSynced(page);
    school.expired = true;
    school.refuses = true;
    school.passwordPosts = 0;
    expect(await page.evaluate(() => window.tigerDuck.refreshTimetable())).toEqual({ status: "sign-in-failed" });
    await expectNextTryIn(desktop, 10 * second);
    const reads = backend.syncReads;
    // The first call may only join a pass that had already read.
    await expect.poll(async () => {
      await syncAgain(page);
      return backend.syncReads;
    }).toBeGreaterThan(reads);
    expect(await tigerSyncStatus(page)).toBe("ok");
    expect(school.passwordPosts).toBe(1);
  }, testInfo, { ...options, mainClockStartsAt: startsAt });
});

test("the school taking the password again after the wait resumes as usual", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  const { school, backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  await savePassword(testInfo, options);
  await refuseAtLaunch(testInfo, options, school);
  const record = () => stat(desktopProfilePath(testInfo, "school-password-refusals.json"))
    .then(() => "kept", () => "deleted");

  await withDesktop(async (desktop) => {
    const page = await launchedPage(desktop);
    await expectSynced(page);
    await expectNextTryIn(desktop, 5 * second);
    expect(school.passwordPosts).toBe(0);

    // The try at the end of the wait is refused too: the second refusal waits 60 seconds.
    await advanceMainClock(desktop, 5 * second);
    await expectNextTryIn(desktop, minute);
    expect(school.passwordPosts).toBe(1);
    await syncAgain(page);
    expect(await tigerSyncStatus(page)).toBe("ok");
    expect(school.passwordPosts).toBe(1);

    school.refuses = false;
    const reads = backend.syncReads;
    await advanceMainClock(desktop, minute);
    await expect.poll(record).toBe("deleted");
    await expect.poll(() => backend.syncReads).toBeGreaterThan(reads);
    await expectSynced(page);
    const posts = school.passwordPosts;
    await syncAgain(page);
    await advanceMainClock(desktop, 24 * hour);
    await delay(300);
    expect(school.passwordPosts).toBe(posts);
  }, testInfo, { ...options, mainClockStartsAt: refusedAt + 5 * second });
});
