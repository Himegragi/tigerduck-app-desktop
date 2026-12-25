import type { ElectronApplication, Locator, Page, TestInfo } from "@playwright/test";
import { access, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import type { IncomingMessage, RequestListener } from "node:http";
import { Readable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { desktopProfilePath, withDesktop } from "./fixtures/electron";
import { advanceMainClock, mainClockWaits } from "./fixtures/main-clock";
import { fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { fakeMoodleCourse } from "./fixtures/moodle-course";
import { expect, test } from "./fixtures/network";
import { fakePassword, fakeStudentId } from "./fixtures/school-login";
import { openSettings } from "./fixtures/settings";
import { loginScreen, signInToSchool } from "./fixtures/sign-in";
import { fakeEmptyTigerSync } from "./fixtures/tigersync";
import { fakeTimetable } from "./fixtures/timetable";

test.use({ systemLanguages: ["zh-TW"] });

const otherStudentId = "FIXTURE-OTHER";
/** Inside the term `fakeTeachingTerm` serves. */
const startsAt = Date.parse("2026-03-02T09:00:00+08:00");
const second = 1000;
const hour = 3600 * second;

interface HeldPost {
  answer(): void;
  refuse(): void;
}

/**
 * A school in front of `school` that records every post of a password, can hold them until the test
 * answers, can run out the class table's and the score pages' sessions, and counts how many posts it
 * ever had open at once.
 */
function fakeCampus(school: RequestListener) {
  let open = 0;
  const campus = {
    holding: false,
    classTableExpired: false,
    scoresExpired: false,
    mostAtOnce: 0,
    posts: [] as { studentId: string; password: string; service: string }[],
    held: [] as HeldPost[],
    respond: (async (request, response) => {
      const url = new URL(request.url ?? "/", "https://school");
      if (campus.classTableExpired && url.pathname === "/ChooseList/D01/D01") {
        return response.writeHead(302, { location: "https://ssoam2.ntust.edu.tw/account/login?service=courses" }).end();
      }
      if (campus.scoresExpired && url.pathname.startsWith("/StuScoreQueryServ/")) {
        return response.writeHead(302, { location: "https://ssoam2.ntust.edu.tw/account/login?service=scores" }).end();
      }
      if (request.method !== "POST" || url.pathname !== "/account/login") return school(request, response);
      open += 1;
      campus.mostAtOnce = Math.max(campus.mostAtOnce, open);
      // A post the app aborts is open no longer either.
      response.once("close", () => { open -= 1; });
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = Buffer.concat(chunks);
      const fields = new URLSearchParams(body.toString("utf8"));
      const service = url.searchParams.get("service") ?? "";
      campus.posts.push({ studentId: fields.get("Username") ?? "", password: fields.get("Password") ?? "", service });
      const post: HeldPost = {
        answer() {
          if (service === "courses") campus.classTableExpired = false;
          school(Object.assign(Readable.from([body]), {
            method: request.method, url: request.url, headers: request.headers,
          }) as unknown as IncomingMessage, response);
        },
        refuse() {
          response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(
            '<div class="validation-summary-errors">帳號或密碼錯誤</div>' +
            '<form id="loginForm" action="/account/login"><input name="Username"><input name="Password"></form>');
        },
      };
      if (campus.holding) campus.held.push(post);
      else post.answer();
    }) as RequestListener,
  };
  return campus;
}

type Campus = ReturnType<typeof fakeCampus>;

/** A backend that will not sign the student in, so that TigerSync offers "sign in again". */
const backendWithoutSignIn: RequestListener = (request, response) => {
  if (request.url !== "/v4/auth/login") return fakeTeachingTerm(request, response);
  request.resume();
  response.writeHead(503, { "content-type": "application/json" }).end(JSON.stringify({ error: "fixture_unavailable" }));
};

const appMessages = (page: Page) => page.evaluate(async () => (await window.tigerDuck.getLocalization()).messages);

const refreshTimetable = (page: Page) =>
  void page.evaluate(() => window.tigerDuck.refreshTimetable().catch(() => undefined)).catch(() => {});
const refreshAssignments = (page: Page) =>
  void page.evaluate(() => window.tigerDuck.refreshAssignments().catch(() => undefined)).catch(() => {});
const refreshScores = (page: Page) =>
  void page.evaluate(() => window.tigerDuck.refreshScoreHistory().catch(() => undefined)).catch(() => {});

/**
 * Waits out the assignment read the sign-in started. One still under way would answer a later call with what
 * it read by the old token, and no renewal would follow.
 */
const assignmentsRead = (page: Page) => page.evaluate(async () => { await window.tigerDuck.refreshAssignments(); });

/** What the sign-in screen asks for, for the moments when no window can show that screen. */
const typeIn = (page: Page, studentId = fakeStudentId, password = fakePassword) => page.evaluate(
  ([id, typed]) => window.tigerDuck.signInToSchool(id, typed, false), [studentId, password]);

const schoolStudentId = (page: Page) => page.evaluate(() => window.tigerDuck.getSchoolStudentId());

const refusalCount = async (testInfo: TestInfo) => {
  const saved = await readFile(desktopProfilePath(testInfo, "school-password-refusals.json"), "utf8")
    .catch(() => undefined);
  return saved ? (JSON.parse(saved) as { data: { count: number } }).data.count : 0;
};

/**
 * Signs in, then opens the sign-in screen from the settings window's "sign in again". Like Mac, the
 * settings offer it only when no saved password can sign in by itself, so the saved one is moved
 * aside until the screen is open.
 */
async function openSignInAgain(desktop: ElectronApplication, testInfo: TestInfo) {
  const page = await desktop.firstWindow();
  await expect(await signInToSchool(page)).toHaveCount(0);
  const settings = await openSettings(desktop, page, "tigersync");
  const messages = await appMessages(settings);
  const saved = desktopProfilePath(testInfo, "school-credentials.json");
  await rename(saved, `${saved}.aside`);
  await settings.getByRole("button", { name: messages.action_sign_in_again, exact: true }).click();
  const login = await loginScreen(settings);
  await expect(login).toBeVisible();
  await rename(`${saved}.aside`, saved);
  return { page, settings, login, messages };
}

/** The screen while its sign-in waits: progress on the button, and the typed password still there. */
async function expectQueued(
  { login, messages }: { login: Locator; messages: Awaited<ReturnType<typeof appMessages>> }, password = fakePassword,
) {
  await expect(login.getByRole("button", { name: messages.browser_sign_in_working, exact: true })).toBeDisabled();
  await expect(login.getByLabel(messages.sign_in_password, { exact: true })).toHaveValue(password);
  await expect(login.getByRole("alert")).toHaveCount(0);
}

async function expectHeld(campus: Campus) {
  await expect.poll(() => campus.held.length).toBe(1);
}

/** Passes the wait after the first refusal, so that the app tries the saved password again. */
async function startRetry(desktop: ElectronApplication, campus: Campus) {
  campus.classTableExpired = true;
  refreshTimetable(await desktop.firstWindow());
  await expectHeld(campus);
  campus.held.shift()!.refuse();
  await expect.poll(() => mainClockWaits(desktop)).toContain(10 * second);
  await advanceMainClock(desktop, 10 * second);
  await expectHeld(campus);
}

type Course = ReturnType<typeof fakeMoodleCourse>;

const automaticSignIns: {
  way: string;
  start(desktop: ElectronApplication, campus: Campus, course: Course): Promise<void>;
  end(post: HeldPost): void;
}[] = [
  {
    way: "a renewal of the school session",
    async start(desktop, campus) {
      campus.classTableExpired = true;
      refreshTimetable(await desktop.firstWindow());
    },
    end: (post) => post.answer(),
  },
  {
    way: "a Moodle renewal",
    async start(desktop, _campus, course) {
      await assignmentsRead(await desktop.firstWindow());
      course.state.token = "fixture-replacement-token";
      refreshAssignments(await desktop.firstWindow());
    },
    end: (post) => post.answer(),
  },
  {
    way: "the retry after a refusal wait",
    start: startRetry,
    end: (post) => post.refuse(),
  },
];

for (const { way, start, end } of automaticSignIns) {
  test(`a typed sign-in waits for ${way}, then signs in with the typed password`, async ({
    desktopOptions, backendHandler, schoolHandler,
  }, testInfo) => {
    backendHandler.respond = backendWithoutSignIn;
    const course = fakeMoodleCourse({ language: "zh" });
    const campus = fakeCampus(course.respond);
    schoolHandler.respond = campus.respond;

    await withDesktop(async (desktop) => {
      const screen = await openSignInAgain(desktop, testInfo);
      campus.holding = true;
      await start(desktop, campus, course);
      await expectHeld(campus);
      const posts = campus.posts.length;

      await signInToSchool(screen.settings);
      await expectQueued(screen);
      await delay(500);
      expect(campus.posts).toHaveLength(posts);

      campus.holding = false;
      end(campus.held.shift()!);
      await expect(screen.login).toHaveCount(0);
      expect(campus.posts.length).toBeGreaterThan(posts);
      expect(campus.posts[posts]).toEqual({ studentId: fakeStudentId, password: fakePassword, service: "courses" });
      expect(campus.mostAtOnce).toBe(1);

      // Like Mac, an accepted typed password forgets the refusals: nothing is left to try.
      expect(await refusalCount(testInfo)).toBe(0);
      const after = campus.posts.length;
      await advanceMainClock(desktop, 24 * hour);
      await delay(300);
      expect(campus.posts).toHaveLength(after);
    }, testInfo, { ...desktopOptions, testKeystore: "available", mainClockStartsAt: startsAt });
  });
}

// While a sign-in is under way, MacLoginView disables its button and shows progress on it
// (MacLoginView.swift:87-101, :159-163), disables the other way off the screen (:124-131) and leaves the
// fields (:43-77) usable. A signed-in student is shown no TigerSync switch (:103, :158). Typed text stays after a failure too
// (:181-190). It shows an error only once a sign-in has one (:79-85).
test("the sign-in screen shows a queued sign-in as signing in until it has its own result", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = backendWithoutSignIn;
  const campus = fakeCampus(fakeMoodleCourse({ language: "zh" }).respond);
  schoolHandler.respond = campus.respond;

  await withDesktop(async (desktop) => {
    const { page, settings, login, messages } = await openSignInAgain(desktop, testInfo);
    const id = login.getByLabel(messages.sign_in_student_id, { exact: true });
    const password = login.getByLabel(messages.sign_in_password, { exact: true });
    const tigerSync = login.getByRole("switch", { name: messages.settings_sync_toggle_label });
    const back = login.getByRole("button", { name: messages.action_back, exact: true });
    const signingIn = async () => {
      await expect(login.getByRole("button", { name: messages.browser_sign_in_working, exact: true })).toBeDisabled();
      await expect(id).toHaveValue(fakeStudentId);
      await expect(password).toHaveValue("mistyped");
      for (const control of [id, password]) await expect(control).toBeEnabled();
      await expect(tigerSync).toHaveCount(0);
      await expect(back).toBeDisabled();
      await expect(login.getByRole("alert")).toHaveCount(0);
    };
    campus.holding = true;
    campus.classTableExpired = true;
    refreshTimetable(page);
    await expectHeld(campus);
    const posts = campus.posts.length;

    await signInToSchool(settings, { password: "mistyped" });
    await signingIn();
    await delay(500);
    await signingIn();
    expect(campus.posts).toHaveLength(posts);

    // The automatic sign-in ends, and only now is the typed password posted.
    campus.held.shift()!.answer();
    await expectHeld(campus);
    expect(campus.posts.at(-1)).toMatchObject({ password: "mistyped" });
    await signingIn();

    campus.held.shift()!.refuse();
    await expect(login.getByRole("alert")).toHaveText(messages.error_sso_sign_in_failed);
    await expect(login.getByRole("button", { name: messages.action_sign_in, exact: true })).toBeEnabled();
    await expect(id).toHaveValue(fakeStudentId);
    await expect(password).toHaveValue("mistyped");
    for (const control of [id, password, back]) await expect(control).toBeEnabled();

    campus.holding = false;
    await signInToSchool(settings);
    await expect(login).toHaveCount(0);
    expect(campus.mostAtOnce).toBe(1);
  }, testInfo, { ...desktopOptions, testKeystore: "available", mainClockStartsAt: startsAt });
});

test("a typed sign-in the school refuses after waiting is not counted, and the retry stays scheduled", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = backendWithoutSignIn;
  const campus = fakeCampus(fakeMoodleCourse({ language: "zh" }).respond);
  schoolHandler.respond = campus.respond;

  await withDesktop(async (desktop) => {
    const screen = await openSignInAgain(desktop, testInfo);
    campus.holding = true;
    await startRetry(desktop, campus);

    await signInToSchool(screen.settings, { password: "mistyped" });
    await expectQueued(screen, "mistyped");
    campus.holding = false;
    campus.held.shift()!.refuse();

    await expect(screen.login.getByRole("alert")).toHaveText(screen.messages.error_sso_sign_in_failed);
    expect(campus.posts.at(-1)).toMatchObject({ password: "mistyped" });
    expect(campus.mostAtOnce).toBe(1);
    // Two refusals of the saved password, none for the typed one, and the next try is still due.
    expect(await refusalCount(testInfo)).toBe(2);
    await expect.poll(() => mainClockWaits(desktop)).toContain(60 * second);
    const posts = campus.posts.length;
    await advanceMainClock(desktop, 60 * second);
    await expect.poll(() => campus.posts.length).toBeGreaterThan(posts);
    expect(campus.posts[posts]).toMatchObject({ password: fakePassword });
  }, testInfo, { ...desktopOptions, testKeystore: "available", mainClockStartsAt: startsAt });
});

// Like Mac's sign-out, which cancels the departing account's requests (AccountSession.swift:101,
// NTUSTSessionManager.swift:183), so the school never has to answer for the student who left.
for (const way of ["a typed sign-in", "a renewal of the school session"]) {
  test(`signing out aborts the password request of ${way}, and the next student signs in at once`, async ({
    desktopOptions, backendHandler, schoolHandler,
  }, testInfo) => {
    backendHandler.respond = backendWithoutSignIn;
    const campus = fakeCampus(fakeTimetable("Networks", { studentIds: [fakeStudentId, otherStudentId] }));
    let aborted = 0;
    schoolHandler.respond = (request, response) => {
      if (request.method === "POST") response.once("close", () => { if (!response.writableFinished) aborted += 1; });
      campus.respond(request, response);
    };

    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      let departing: Promise<unknown> | undefined;
      if (way === "a typed sign-in") {
        campus.holding = true;
        departing = typeIn(page);
        // A failed check below closes the app under this request; that must not hide the check.
        departing.catch(() => {});
      } else {
        await expect(await signInToSchool(page)).toHaveCount(0);
        // The class table's own first refresh is over, so the next one is a new read.
        await page.evaluate(() => window.tigerDuck.refreshTimetable());
        campus.holding = true;
        campus.classTableExpired = true;
        refreshTimetable(page);
      }
      await expectHeld(campus);
      const late = campus.held.shift()!;

      await page.evaluate(() => window.tigerDuck.signOut());
      await expect.poll(() => aborted, { timeout: 5 * second }).toBe(1);
      if (departing) expect(await departing).toEqual({ ok: false, error: "busy" });
      campus.holding = false;
      campus.classTableExpired = false;
      expect(await typeIn(page, otherStudentId)).toMatchObject({ ok: true, studentId: otherStudentId });

      // The school's late refusal reaches nobody: it signs nobody in or out, and counts against no one.
      late.refuse();
      await delay(500);
      expect(await schoolStudentId(page)).toBe(otherStudentId);
      expect(await refusalCount(testInfo)).toBe(0);
    }, testInfo, { ...desktopOptions, testKeystore: "available" });
  });
}

test("signing out while a typed sign-in waits posts no password, and leaves the typed one on screen", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = backendWithoutSignIn;
  const campus = fakeCampus(fakeMoodleCourse({ language: "zh" }).respond);
  schoolHandler.respond = campus.respond;

  await withDesktop(async (desktop) => {
    const screen = await openSignInAgain(desktop, testInfo);
    campus.holding = true;
    campus.classTableExpired = true;
    refreshTimetable(screen.page);
    await expectHeld(campus);
    const posts = campus.posts.length;

    await signInToSchool(screen.settings);
    await expectQueued(screen);
    await screen.page.evaluate(() => window.tigerDuck.signOut());
    campus.holding = false;
    campus.held.shift()!.answer();

    await expect(screen.login.getByRole("button", { name: screen.messages.action_sign_in, exact: true })).toBeEnabled();
    await expect(screen.login.getByLabel(screen.messages.sign_in_password, { exact: true })).toHaveValue(fakePassword);
    await expect(screen.login.getByRole("alert")).toHaveCount(0);
    await delay(500);
    expect(campus.posts).toHaveLength(posts);
    expect(await schoolStudentId(screen.page)).toBeNull();
  }, testInfo, { ...desktopOptions, testKeystore: "available", mainClockStartsAt: startsAt });
});

// Signing in as another student signs the earlier one out first, which aborts their request.
test("a typed sign-in as another student does not wait, and nothing more goes out with the earlier password", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = backendWithoutSignIn;
  const campus = fakeCampus(fakeTimetable("Networks", { studentIds: [fakeStudentId, otherStudentId] }));
  schoolHandler.respond = campus.respond;

  await withDesktop(async (desktop) => {
    const screen = await openSignInAgain(desktop, testInfo);
    campus.holding = true;
    campus.classTableExpired = true;
    refreshTimetable(screen.page);
    await expectHeld(campus);
    // A second automatic sign-in of the earlier student waits behind the first.
    campus.scoresExpired = true;
    refreshScores(screen.page);
    await delay(500);
    const posts = campus.posts.length;

    campus.holding = false;
    await signInToSchool(screen.settings, { studentId: otherStudentId });

    await expect(screen.login).toHaveCount(0);
    await delay(500);
    expect(campus.posts.slice(posts).map((post) => post.studentId))
      .toEqual(campus.posts.slice(posts).map(() => otherStudentId));
    expect(campus.posts[posts]).toMatchObject({ studentId: otherStudentId, service: "courses" });
    expect(campus.posts.filter((post) => post.service === "scores")).toHaveLength(0);
    expect(campus.mostAtOnce).toBe(1);
    expect(await schoolStudentId(screen.page)).toBe(otherStudentId);
  }, testInfo, { ...desktopOptions, testKeystore: "available", mainClockStartsAt: startsAt });
});

test("a typed sign-in goes ahead of the automatic ones still queued, which go on if it is refused", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = backendWithoutSignIn;
  const campus = fakeCampus(fakeMoodleCourse({ language: "zh" }).respond);
  schoolHandler.respond = campus.respond;

  await withDesktop(async (desktop) => {
    const screen = await openSignInAgain(desktop, testInfo);
    campus.holding = true;
    campus.classTableExpired = true;
    refreshTimetable(screen.page);
    await expectHeld(campus);
    campus.scoresExpired = true;
    refreshScores(screen.page);
    await delay(500);
    const posts = campus.posts.length;

    await signInToSchool(screen.settings, { password: "mistyped" });
    await expectQueued(screen, "mistyped");
    campus.held.shift()!.answer();
    await expectHeld(campus);
    expect(campus.posts.slice(posts)).toEqual([{ studentId: fakeStudentId, password: "mistyped", service: "courses" }]);
    campus.holding = false;
    campus.held.shift()!.answer();

    await expect(screen.login.getByRole("alert")).toHaveText(screen.messages.error_sso_sign_in_failed);
    await expect.poll(() => campus.posts.slice(posts + 1))
      .toEqual([{ studentId: fakeStudentId, password: fakePassword, service: "scores" }]);
    expect(campus.mostAtOnce).toBe(1);
  }, testInfo, { ...desktopOptions, testKeystore: "available", mainClockStartsAt: startsAt });
});

test("an automatic sign-in waits for a typed one, and posts nothing once it is accepted", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = backendWithoutSignIn;
  const campus = fakeCampus(fakeMoodleCourse({ language: "zh" }).respond);
  schoolHandler.respond = campus.respond;

  await withDesktop(async (desktop) => {
    const screen = await openSignInAgain(desktop, testInfo);
    campus.holding = true;
    await signInToSchool(screen.settings);
    await expectHeld(campus);
    const posts = campus.posts.length;

    campus.scoresExpired = true;
    refreshScores(screen.page);
    await delay(1000);
    expect(campus.posts).toHaveLength(posts);

    campus.holding = false;
    campus.held.shift()!.answer();
    await expect(screen.login).toHaveCount(0);
    await delay(500);
    expect(campus.posts.filter((post) => post.service === "scores")).toHaveLength(0);
    expect(campus.mostAtOnce).toBe(1);
  }, testInfo, { ...desktopOptions, testKeystore: "available", mainClockStartsAt: startsAt });
});

test("a second screen joins the renewal under way while a typed sign-in waits behind it", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = backendWithoutSignIn;
  const course = fakeMoodleCourse({ language: "zh" });
  const campus = fakeCampus(course.respond);
  let views = 0;
  schoolHandler.respond = (request, response) => {
    if (request.url?.includes("mod_forum_view_forum_discussion")) views += 1;
    campus.respond(request, response);
  };

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(await signInToSchool(page)).toHaveCount(0);
    await assignmentsRead(page);
    campus.holding = true;
    course.state.token = "fixture-replacement-token";
    refreshAssignments(page);
    await expectHeld(campus);

    const typed = typeIn(page);
    await delay(500);
    const viewed = page.evaluate(() => window.tigerDuck.markDiscussionViewed(9));
    await expect.poll(() => views).toBe(1);
    await delay(500);
    campus.holding = false;
    campus.held.shift()!.answer();

    await viewed;
    // Once with the run-out token, and once with the one the renewal fetched.
    expect(views).toBe(2);
    expect(await typed).toMatchObject({ ok: true });
    expect(campus.mostAtOnce).toBe(1);
  }, testInfo, { ...desktopOptions, testKeystore: "available", mainClockStartsAt: startsAt });
});

/** One launch that signs in, so that the next one signs in by itself with the saved password. */
async function savePassword(testInfo: TestInfo, options: Parameters<typeof withDesktop>[2]) {
  await withDesktop(async (desktop) => {
    // Only prepares the profile. A busy Windows machine can hold up the sign-in's file writes for seconds.
    await expect(await signInToSchool(await desktop.firstWindow())).toHaveCount(0, { timeout: 30 * second });
  }, testInfo, options);
}

test("a second screen joins the retry under way while a typed sign-in waits behind it", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = backendWithoutSignIn;
  const campus = fakeCampus(fakeTimetable("Networks", { language: "zh" }));
  schoolHandler.respond = campus.respond;
  const options = { ...desktopOptions, testKeystore: "available" as const };
  await savePassword(testInfo, options);
  campus.holding = true;

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    // The launch's sign-in is refused, which leaves the student signed in with no school connection.
    await expectHeld(campus);
    campus.held.shift()!.refuse();
    await expect.poll(() => mainClockWaits(desktop)).toContain(10 * second);
    await advanceMainClock(desktop, 10 * second);
    await expectHeld(campus);

    const typed = typeIn(page, fakeStudentId, "mistyped");
    await delay(500);
    const refreshed = page.evaluate(() => window.tigerDuck.refreshTimetable());
    await delay(500);
    campus.holding = false;
    campus.held.shift()!.answer();

    expect(await refreshed).toMatchObject({ status: "updated" });
    expect(await typed).toEqual({ ok: false, error: "invalid-credentials" });
    expect(campus.mostAtOnce).toBe(1);
  }, testInfo, { ...options, mainClockStartsAt: startsAt });
});

// Like MacRootView.swift:9-12, a saved sign-in shows the main window at once, and only a student without
// one gets the sign-in screen. The automatic sign-in's failure leaves that window in place
// (AuthService.swift:105-110, SchoolAccountSignIn.swift:73-95).
for (const outcome of ["accepted", "refused"]) {
  test(`launch shows the main window and saved data while the automatic sign-in runs, and keeps it when ${outcome}`, async ({
    desktopOptions, backendHandler, schoolHandler,
  }, testInfo) => {
    backendHandler.respond = backendWithoutSignIn;
    const campus = fakeCampus(fakeTimetable("Networks", { language: "zh" }));
    schoolHandler.respond = campus.respond;
    const options = { ...desktopOptions, testKeystore: "available" as const };
    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      await expect(await signInToSchool(page)).toHaveCount(0);
      expect(await page.evaluate(() => window.tigerDuck.refreshTimetable())).toMatchObject({ status: "updated" });
    }, testInfo, options);
    campus.posts.length = 0;
    campus.holding = true;

    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      const messages = await appMessages(page);
      await expectHeld(campus);
      await expect(page.getByRole("navigation")).toBeVisible({ timeout: 5 * second });
      await expect(await loginScreen(page)).toHaveCount(0);
      await page.getByRole("navigation").getByRole("button", { name: messages.feature_class_table, exact: true }).click();
      await expect(page.getByRole("button", { name: /^Networks/ }).first()).toBeVisible();

      // A refresh asked for meanwhile waits for that sign-in rather than asking the student to sign in.
      let answered = false;
      const refreshed = page.evaluate(() => window.tigerDuck.refreshTimetable());
      void refreshed.then(() => { answered = true; }, () => {});
      await delay(500);
      expect(answered).toBe(false);
      expect(campus.posts).toHaveLength(1);

      campus.holding = false;
      const post = campus.held.shift()!;
      if (outcome === "accepted") post.answer();
      else post.refuse();
      expect(await refreshed).toMatchObject({ status: outcome === "accepted" ? "updated" : "sign-in-failed" });
      expect(campus.posts).toHaveLength(1);
      await expect(page.getByRole("navigation")).toBeVisible();
      await expect(await loginScreen(page)).toHaveCount(0);
      await expect(page.getByRole("button", { name: /^Networks/ }).first()).toBeVisible();
    }, testInfo, options);
  });
}

// Until the launch's own sign-in is over no window shows the sign-in screen, so these ask for the
// sign-in the way that screen does.
for (const studentId of [fakeStudentId, otherStudentId]) {
  test(`a typed sign-in as ${studentId === fakeStudentId ? "the same" : "another"} student waits for the launch's automatic one`, async ({
    desktopOptions, backendHandler, schoolHandler,
  }, testInfo) => {
    backendHandler.respond = backendWithoutSignIn;
    const campus = fakeCampus(fakeTimetable("Networks", { studentIds: [fakeStudentId, otherStudentId] }));
    schoolHandler.respond = campus.respond;
    const options = { ...desktopOptions, testKeystore: "available" as const };
    await savePassword(testInfo, options);
    const earlierData = desktopProfilePath(testInfo, "feature-cache", "personal", "earlier-student.json");
    await mkdir(desktopProfilePath(testInfo, "feature-cache", "personal"), { recursive: true });
    await writeFile(earlierData, "{}");
    campus.posts.length = 0;
    campus.holding = true;

    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      await expectHeld(campus);
      const typed = typeIn(page, studentId);
      await delay(500);
      expect(campus.posts).toHaveLength(1);
      campus.holding = false;
      campus.held.shift()!.answer();

      expect(await typed).toMatchObject({ ok: true, studentId });
      expect(campus.posts.map((post) => post.studentId)).toContain(studentId);
      expect(campus.posts[1]).toMatchObject({ studentId, service: "courses" });
      expect(campus.mostAtOnce).toBe(1);
      expect(await schoolStudentId(page)).toBe(studentId);
      // Like Mac, signing in as another student first signs the earlier one out.
      const kept = await access(earlierData).then(() => true, () => false);
      expect(kept).toBe(studentId === fakeStudentId);
    }, testInfo, options);
  });
}

test("signing out while a typed sign-in waits for the launch's automatic one posts no typed password", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = backendWithoutSignIn;
  const campus = fakeCampus(fakeTimetable("Networks"));
  schoolHandler.respond = campus.respond;
  const options = { ...desktopOptions, testKeystore: "available" as const };
  await savePassword(testInfo, options);
  campus.posts.length = 0;
  campus.holding = true;

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expectHeld(campus);
    const typed = typeIn(page);
    await delay(500);
    await page.evaluate(() => window.tigerDuck.signOut());
    campus.holding = false;
    campus.held.shift()!.answer();

    expect(await typed).toEqual({ ok: false, error: "busy" });
    await delay(500);
    expect(campus.posts).toHaveLength(1);
    expect(await schoolStudentId(page)).toBeNull();
  }, testInfo, options);
});

// Spec #11 story 18 while the launch's own sign-in is still under way, the main window already showing.
for (const queued of [false, true]) {
  test(`a TigerDuck session ended during the launch sign-in${queued ? ", with a typed one queued behind it," : ""} signs out at once`, async ({
    desktopOptions, backendHandler, schoolHandler,
  }, testInfo) => {
    test.slow(); // Two launches.
    let ended = false;
    let refresh: (() => void) | undefined;
    const tigerSync = fakeEmptyTigerSync({}, fakeTeachingTerm);
    backendHandler.respond = (request, response) => {
      if (!ended || request.url !== "/v4/auth/refresh") return tigerSync(request, response);
      request.resume();
      refresh = () => response.writeHead(401, { "content-type": "application/json" })
        .end(JSON.stringify({ error: "session_revoked" }));
    };
    const campus = fakeCampus(fakeTimetable("Networks"));
    schoolHandler.respond = campus.respond;
    const options = { ...desktopOptions, testKeystore: "available" as const };
    const session = desktopProfilePath(testInfo, "tigerduck-session.json");
    await withDesktop(async (desktop) => {
      await expect(await signInToSchool(await desktop.firstWindow())).toHaveCount(0);
      await expect.poll(() => access(session).then(() => true, () => false)).toBe(true);
    }, testInfo, options);
    const personal = desktopProfilePath(testInfo, "feature-cache", "personal", "earlier.json");
    await mkdir(desktopProfilePath(testInfo, "feature-cache", "personal"), { recursive: true });
    await writeFile(personal, "{}");
    campus.posts.length = 0;
    campus.holding = true;
    ended = true;

    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      await expectHeld(campus);
      await expect(page.getByRole("navigation")).toBeVisible();
      const typed = queued ? typeIn(page) : undefined;
      // A failed assertion below closes the window under it.
      void typed?.catch(() => {});
      // The saved session has run out, so the launch refreshes it.
      await expect.poll(() => !!refresh).toBe(true);
      await delay(300);
      refresh!();
      await expect(await loginScreen(page)).toBeVisible({ timeout: 5 * second });
      for (const file of ["school-credentials.json", "moodle-token.json", "tigerduck-session.json"]) {
        await expect.poll(() => access(desktopProfilePath(testInfo, file)).then(() => "kept", () => "deleted")).toBe("deleted");
      }
      await expect.poll(() => access(personal).then(() => "kept", () => "deleted")).toBe("deleted");
      if (typed) expect(await typed).toMatchObject({ ok: false, error: "busy" });

      // The school's answer comes late, to a request the app has hung up on.
      campus.holding = false;
      campus.held.shift()!.answer();
      await delay(500);
      expect(await schoolStudentId(page)).toBeNull();
      expect(campus.posts).toHaveLength(1);
      await expect(await loginScreen(page)).toBeVisible();

      ended = false;
      await expect(await signInToSchool(page)).toHaveCount(0);
      expect(await schoolStudentId(page)).toBe(fakeStudentId);
    }, testInfo, { ...options, mainClockStartsAt: Date.now() + 2 * hour });
  });
}

test("the first TigerSync pass after a slow launch sign-in runs, and only it counts towards the backoff", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  test.slow(); // Two launches.
  const server: { failure?: number } = {};
  const tigerSync = fakeEmptyTigerSync(server, fakeTeachingTerm);
  const synced: string[] = [];
  backendHandler.respond = (request, response) => {
    if (/^\/v4\/(sync|devices)/.test(request.url ?? "")) synced.push(request.url!);
    tigerSync(request, response);
  };
  const campus = fakeCampus(fakeTimetable("Networks"));
  // Home's assignment read, which asks for a pass of its own once it is done.
  const heldReads: (() => void)[] = [];
  let holdingReads = false;
  schoolHandler.respond = (request, response) => {
    if (holdingReads && request.url?.startsWith("/webservice/rest/server.php")) {
      heldReads.push(() => campus.respond(request, response));
    } else campus.respond(request, response);
  };
  const options = { ...desktopOptions, testKeystore: "available" as const, mainClockStartsAt: startsAt };
  await savePassword(testInfo, options);
  campus.holding = true;
  holdingReads = true;
  synced.length = 0;

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expectHeld(campus);
    // The minutes the sign-in takes: no pass runs, so none has failed.
    for (let minute = 0; minute < 3; minute++) await advanceMainClock(desktop, 60 * second);
    await delay(300);
    expect(synced).toEqual([]);
    server.failure = 400;
    campus.holding = false;
    campus.held.shift()!.answer();
    // Each failing pass sends the device's preferences once.
    const passes = () => synced.filter((url) => url.endsWith("/preferences")).length;
    await expect.poll(passes).toBeGreaterThan(0);
    // One failed pass doubles the minute once.
    await expect.poll(() => mainClockWaits(desktop)).toContain(120 * second);
    // The launch's school reads end after it and ask for another pass, which fails too.
    await expect.poll(() => heldReads.length).toBeGreaterThan(0);
    holdingReads = false;
    for (const answer of heldReads.splice(0)) answer();
    await expect.poll(passes).toBeGreaterThan(1);
    await expect.poll(() => page.evaluate(async () => (await window.tigerDuck.getSyncStatus()).services.tigerSync))
      .toMatchObject({ state: "failed", syncing: false });
    const waits = await mainClockWaits(desktop);
    expect(waits).not.toContain(240 * second);
    expect(waits).toContain(120 * second);
  }, testInfo, options);
});

test("no Sign in again shows while the launch signs in with a good saved password", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  test.slow(); // Two launches.
  backendHandler.respond = backendWithoutSignIn;
  const campus = fakeCampus(fakeTimetable("Networks"));
  schoolHandler.respond = campus.respond;
  const options = { ...desktopOptions, testKeystore: "available" as const };
  await savePassword(testInfo, options);
  campus.holding = true;

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    const messages = await appMessages(page);
    await expectHeld(campus);
    await expect(page.getByRole("navigation")).toBeVisible();
    const settings = await openSettings(desktop, page, "tigersync");
    await expect(settings.getByText(messages.common_auto_sign_in_failed, { exact: true })).toHaveCount(0);
    const offered = settings.getByRole("button", { name: messages.action_sign_in_again, exact: true });
    await delay(1000);
    await expect(offered).toHaveCount(0);
    campus.holding = false;
    campus.held.shift()!.answer();
    await expect.poll(() => page.evaluate(async () => (await window.tigerDuck.getSyncStatus()).device.signInFailed)).toBe(true);
    await expect(offered).toHaveCount(0);
  }, testInfo, options);
});

/** A course with one file, in front of the fake course. */
function courseWithFile() {
  const course = fakeMoodleCourse({ language: "zh" });
  const file = "https://moodle2.ntust.edu.tw/webservice/pluginfile.php/3/notes.pdf";
  const respond: RequestListener = (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname.startsWith("/webservice/pluginfile.php/")) {
      request.resume();
      return response.writeHead(200, { "content-type": "application/pdf" }).end("%PDF");
    }
    if (url.searchParams.get("wsfunction") === "core_course_get_contents") {
      return response.end(JSON.stringify([{ id: 1, name: "Week one", modules: [{ id: 2, instance: 2, name: "Handout",
        modname: "resource", contents: [{ type: "file", filename: "notes.pdf", fileurl: file }] }] }]));
    }
    return course.respond(request, response);
  };
  return { respond, file };
}

for (const outcome of ["accepted", "refused"] as const) {
  test(`a course page and a download opened during the launch sign-in wait for it, ${outcome}, on one password post`, async ({
    desktopOptions, backendHandler, schoolHandler,
  }, testInfo) => {
    test.slow(); // Two launches.
    backendHandler.respond = backendWithoutSignIn;
    const course = courseWithFile();
    const campus = fakeCampus(course.respond);
    let courseReads = 0;
    schoolHandler.respond = (request, response) => {
      if (request.url?.includes("core_course_get_contents")) courseReads++;
      return campus.respond(request, response);
    };
    const options = { ...desktopOptions, testKeystore: "available" as const, mainClockStartsAt: startsAt };
    const openCourse = async (page: Page) => {
      const messages = await appMessages(page);
      await page.getByRole("navigation").getByRole("button", { name: messages.feature_class_table, exact: true }).click();
      await page.getByRole("button", { name: /^Networks/ }).first().click();
      return { panel: page.getByRole("dialog"), files: page.getByRole("button", { name: `${messages.course_detail_files_label} 1` }), messages };
    };
    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      await expect(await signInToSchool(page)).toHaveCount(0);
      await expect((await openCourse(page)).files).toBeVisible();
    }, testInfo, options);
    campus.posts.length = 0;
    campus.holding = true;
    courseReads = 0;

    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      await desktop.evaluate(({ shell }) => { shell.openPath = async path => { Reflect.set(shell, "handout", path); return ""; }; });
      const opened = () => desktop.evaluate(({ shell }) => !!Reflect.get(shell, "handout"));
      await expectHeld(campus);
      // Old enough for the course to need reading again.
      await page.clock.install();
      await page.clock.fastForward(300_000);
      const { panel, files } = await openCourse(page);
      let answered = false;
      const download = page.evaluate(
        (url) => window.tigerDuck.openCourseFile("1142", "CS200001", url), course.file);
      void download.then(() => { answered = true; }, () => {});
      await delay(1000);
      expect(answered).toBe(false);
      // Like Mac, the saved copy shows at once, however old, while the read over it waits.
      await expect(files).toBeVisible();
      expect(courseReads).toBe(0);
      expect(campus.posts).toHaveLength(1);

      campus.holding = false;
      const post = campus.held.shift()!;
      if (outcome === "accepted") {
        post.answer();
        expect(await download).toBeUndefined();
        expect(await opened()).toBe(true);
        await expect.poll(() => courseReads).toBeGreaterThan(0);
        await files.click();
        await expect(panel.getByRole("button", { name: "Handout", exact: true })).toBeVisible();
      } else {
        post.refuse();
        expect(await download).toBeUndefined();
        expect(await page.evaluate(() => window.tigerDuck.getCourseDownloads()))
          .toMatchObject([{ failure: { kind: "sign-in-not-accepted" } }]);
        expect(await opened()).toBe(false);
      }
      await delay(500);
      expect(campus.posts).toHaveLength(1);
      expect(await refusalCount(testInfo)).toBe(outcome === "accepted" ? 0 : 1);
    }, testInfo, options);
  });
}
