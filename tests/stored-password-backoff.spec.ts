import type { ElectronApplication, Locator, Page, TestInfo } from "@playwright/test";
import { readFile, rm, stat } from "node:fs/promises";
import type { RequestListener, ServerResponse } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { desktopProfilePath, withDesktop } from "./fixtures/electron";
import { advanceMainClock, mainClockWaits, passTimeBeforeTimers, sleepAndResume } from "./fixtures/main-clock";
import { fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { fakeMoodleCourse } from "./fixtures/moodle-course";
import { expect, test } from "./fixtures/network";
import { fakePassword, fakeSchoolLogin, fakeStudentId, withFakeTigerDuckLogin } from "./fixtures/school-login";
import { signOutInSettings } from "./fixtures/settings";
import { loginScreen, signInToSchool } from "./fixtures/sign-in";

test.use({ systemLanguages: ["zh-TW"] });

const otherStudentId = "FIXTURE-OTHER";
const startsAt = Date.parse("2027-03-01T09:00:00+08:00");
const second = 1000;
const minute = 60 * second;
const hour = 60 * minute;

/** A school that can start refusing every password, and counts the posts that carry one. */
function fakeSchool() {
  const accepting = fakeSchoolLogin({ studentIds: [fakeStudentId, otherStudentId] });
  const refusing = fakeSchoolLogin({ studentIds: [] });
  const school = {
    refuses: false,
    passwordPosts: 0,
    respond: ((request, response) => {
      if (request.method === "POST" && new URL(request.url ?? "/", "https://school").pathname === "/account/login") {
        school.passwordPosts += 1;
      }
      return (school.refuses ? refusing : accepting)(request, response);
    }) as RequestListener,
  };
  return school;
}

type Options = Parameters<typeof withDesktop>[2];

/** Signs in with a password the school accepts, so the next launch has one saved. */
async function savePassword(testInfo: TestInfo, options: Options) {
  await withDesktop(async (desktop) => {
    await expect(await signInToSchool(await desktop.firstWindow())).toHaveCount(0);
  }, testInfo, options);
}

async function expectSignedIn(page: Page) {
  await expect(page.getByRole("status").filter({ hasText: "已登入台科大 SSO" })).toBeVisible();
  await expect(await loginScreen(page)).toHaveCount(0);
}

/** Waits for the app to schedule its next try, `wait` from now. */
async function expectNextTryIn(desktop: ElectronApplication, wait: number) {
  await expect.poll(() => mainClockWaits(desktop)).toContain(wait);
}

/** Passes `wait`, and checks that nothing is posted until all of it has passed. */
async function expectPostAfter(desktop: ElectronApplication, school: { passwordPosts: number }, wait: number) {
  const posts = school.passwordPosts;
  await expectNextTryIn(desktop, wait);
  await advanceMainClock(desktop, wait - 1);
  await delay(300);
  expect(school.passwordPosts).toBe(posts);
  await advanceMainClock(desktop, 1);
  await expect.poll(() => school.passwordPosts).toBeGreaterThan(posts);
}

const savedCredentials = (testInfo: TestInfo) => readFile(desktopProfilePath(testInfo, "school-credentials.json"), "utf8");

test("a refused saved password is kept and retried after 10 seconds, 60 seconds, 5 minutes, then every 6 hours", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  const school = fakeSchool();
  schoolHandler.respond = school.respond;
  const options = { ...desktopOptions, testKeystore: "available" as const };
  await savePassword(testInfo, options);
  const saved = await savedCredentials(testInfo);
  school.refuses = true;
  school.passwordPosts = 0;

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expectSignedIn(page);
    expect(school.passwordPosts).toBe(1);

    for (const wait of [10 * second, minute, 5 * minute, 6 * hour, 6 * hour]) {
      const posts = school.passwordPosts;
      await expectPostAfter(desktop, school, wait);
      expect(school.passwordPosts).toBe(posts + 1);
    }
    expect(await savedCredentials(testInfo)).toBe(saved);

    // The password works again: the next try signs in to the school and reuses the saved Moodle token.
    school.refuses = false;
    school.passwordPosts = 0;
    await expectPostAfter(desktop, school, 6 * hour);
    await expect.poll(() => school.passwordPosts).toBe(1);
    await advanceMainClock(desktop, 24 * hour);
    await delay(300);
    expect(school.passwordPosts).toBe(1);
    expect(await savedCredentials(testInfo)).toBe(saved);
  }, testInfo, { ...options, mainClockStartsAt: startsAt });
});

test("a saved password only Moodle refuses is counted, though the school sign-in before it succeeded", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  const school = fakeSchool();
  schoolHandler.respond = school.respond;
  const options = { ...desktopOptions, testKeystore: "available" as const };
  await savePassword(testInfo, options);
  // An older profile has the saved password but no Moodle token, so startup needs to harvest one.
  await rm(desktopProfilePath(testInfo, "moodle-token.json"));
  const refusingMoodle = fakeSchoolLogin({ rejectMoodleLogin: true });
  schoolHandler.respond = (request, response) => {
    if (request.method === "POST" && request.url?.startsWith("/account/login")) school.passwordPosts += 1;
    return refusingMoodle(request, response);
  };
  school.passwordPosts = 0;

  await withDesktop(async (desktop) => {
    await expectSignedIn(await desktop.firstWindow());
    expect(school.passwordPosts).toBe(2);
    await expectPostAfter(desktop, school, 10 * second);
    await expectNextTryIn(desktop, minute);
    expect(school.passwordPosts).toBe(4);
  }, testInfo, { ...options, mainClockStartsAt: startsAt });
});

test("an accepted school sign-in starts the count over, even when Moodle then refuses the password", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  const school = fakeSchool();
  schoolHandler.respond = school.respond;
  const options = { ...desktopOptions, testKeystore: "available" as const };
  await savePassword(testInfo, options);
  await rm(desktopProfilePath(testInfo, "moodle-token.json"));
  const refusedAt = await refuse(testInfo, options, school, 1);
  schoolHandler.respond = fakeSchoolLogin({ rejectMoodleLogin: true });

  await withDesktop(async (desktop) => {
    await expectSignedIn(await desktop.firstWindow());
    await expectNextTryIn(desktop, 10 * second);
  }, testInfo, { ...options, mainClockStartsAt: refusedAt + 10 * second });
});

for (const record of ["deleted", "left behind because it cannot be deleted"]) {
  test(`a retry the school accepts signs in to TigerDuck too, with the refusal record ${record}`, async ({
    desktopOptions, backendHandler, schoolHandler,
  }, testInfo) => {
    let backendSignIns = 0;
    const backendLogin = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
    backendHandler.respond = (request, response) => {
      if (request.url?.startsWith("/v4/auth/")) backendSignIns += 1;
      backendLogin(request, response);
    };
    const school = fakeSchool();
    schoolHandler.respond = school.respond;
    const options = { ...desktopOptions, testKeystore: "available" as const };
    await savePassword(testInfo, options);
    // With no TigerDuck session and no saved Moodle token left (#200 signs in with one, taking no
    // password), a session can only come from signing in with a school connection.
    await rm(desktopProfilePath(testInfo, "tigerduck-session.json"));
    await rm(desktopProfilePath(testInfo, "moodle-token.json"));
    school.refuses = true;
    backendSignIns = 0;

    await withDesktop(async (desktop) => {
      await expectSignedIn(await desktop.firstWindow());
      await expectNextTryIn(desktop, 10 * second);
      if (record !== "deleted") {
        await desktop.evaluate(() => {
          const fs = process.getBuiltinModule("node:fs/promises") as typeof import("node:fs/promises");
          const { rm } = fs;
          fs.rm = (path, options) => String(path).endsWith("school-password-refusals.json")
            ? Promise.reject(new Error("EPERM")) : rm(path, options);
        });
      }
      // With no school connection yet, nothing has gone to TigerDuck.
      expect(backendSignIns).toBe(0);
      school.refuses = false;
      await advanceMainClock(desktop, 10 * second);
      await expect.poll(() => backendSignIns).toBeGreaterThan(0);
    }, testInfo, { ...options, mainClockStartsAt: startsAt });

    // The accepted retry started the count over, on disk too: after a restart, the next refusal is
    // again the first.
    school.refuses = true;
    await withDesktop(async (desktop) => {
      await expectSignedIn(await desktop.firstWindow());
      await expect.poll(async () => {
        const saved = await readFile(desktopProfilePath(testInfo, "school-password-refusals.json"), "utf8")
          .catch(() => undefined);
        return saved && (JSON.parse(saved) as { data: { count: number } }).data.count;
      }).toBe(1);
    }, testInfo, { ...options, mainClockStartsAt: startsAt + hour });
  });
}

test("time the computer spends asleep counts towards the wait", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  const school = fakeSchool();
  schoolHandler.respond = school.respond;
  const options = { ...desktopOptions, testKeystore: "available" as const };
  await savePassword(testInfo, options);
  school.refuses = true;
  school.passwordPosts = 0;

  await withDesktop(async (desktop) => {
    await expectSignedIn(await desktop.firstWindow());
    await expectNextTryIn(desktop, 10 * second);
    await sleepAndResume(desktop, 4 * second);
    // Six seconds are left, which the test clock holds like any wait of five seconds or more.
    await expectNextTryIn(desktop, 6 * second);
    expect(school.passwordPosts).toBe(1);
    await sleepAndResume(desktop, hour);
    await expect.poll(() => school.passwordPosts).toBe(2);
  }, testInfo, { ...options, mainClockStartsAt: startsAt });
});

test("the sign-in page counts as a refusal whatever HTTP status it comes with", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  const school = fakeSchool();
  schoolHandler.respond = school.respond;
  const options = { ...desktopOptions, testKeystore: "available" as const };
  await savePassword(testInfo, options);
  schoolHandler.respond = (request, response) => {
    if (request.method !== "POST") return school.respond(request, response);
    request.resume();
    refusalPage(response, 401);
  };

  await withDesktop(async (desktop) => {
    await expectSignedIn(await desktop.firstWindow());
    await expectNextTryIn(desktop, 10 * second);
  }, testInfo, { ...options, mainClockStartsAt: startsAt });
});

const refusedText = "登入失敗，請確認您的帳號與密碼。";

async function visit(page: Page, feature: string) {
  await page.getByRole("button", { name: feature, exact: true }).click();
  return page.getByRole("main");
}

/** One launch that finds the saved password refused `times` times. Returns when the last one came. */
async function refuse(testInfo: TestInfo, options: Options, school: ReturnType<typeof fakeSchool>, times: number) {
  school.refuses = true;
  await withDesktop(async (desktop) => {
    await expectSignedIn(await desktop.firstWindow());
    for (const wait of [10 * second, minute, 5 * minute].slice(0, times - 1)) {
      await expectPostAfter(desktop, school, wait);
    }
    await expectNextTryIn(desktop, [10 * second, minute, 5 * minute][times - 1]);
  }, testInfo, { ...options, mainClockStartsAt: startsAt });
  return startsAt + [0, 10 * second, 10 * second + minute][times - 1];
}

test("the wait survives a restart, and nothing is posted until it is over", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  const school = fakeSchool();
  schoolHandler.respond = school.respond;
  const options = { ...desktopOptions, testKeystore: "available" as const };
  await savePassword(testInfo, options);
  const refusedAt = await refuse(testInfo, options, school, 2);
  school.passwordPosts = 0;

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expectSignedIn(page);
    const scores = await visit(page, "歷年成績");
    await expect(scores.getByRole("alert")).toHaveText(refusedText);
    await expect(scores.getByRole("button", { name: "重新登入", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "同步狀態", exact: true }).click();
    await expect(page.getByRole("group", { name: "同步狀態" }).getByText(refusedText, { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    expect(school.passwordPosts).toBe(0);

    await expectPostAfter(desktop, school, 40 * second);
    await expectNextTryIn(desktop, 5 * minute);
  }, testInfo, { ...options, mainClockStartsAt: refusedAt + 20 * second });
});

const refusalRecord = (testInfo: TestInfo) => stat(desktopProfilePath(testInfo, "school-password-refusals.json"));

const typeIn = (page: Page, studentId: string, password = fakePassword) => page.evaluate(
  ([id, typed]) => window.tigerDuck.signInToSchool(id, typed, false), [studentId, password]);

for (const { way, clear } of [
  {
    way: "an automatic sign-in the school accepts",
    clear: async (desktop: ElectronApplication, school: ReturnType<typeof fakeSchool>) => {
      school.refuses = false;
      await expectPostAfter(desktop, school, 5 * minute);
    },
  },
  {
    way: "a typed sign-in the school accepts",
    clear: async (desktop: ElectronApplication, school: ReturnType<typeof fakeSchool>) => {
      school.refuses = false;
      expect(await typeIn(await desktop.firstWindow(), fakeStudentId)).toMatchObject({ ok: true });
    },
  },
  {
    way: "a typed sign-in as another student",
    clear: async (desktop: ElectronApplication, school: ReturnType<typeof fakeSchool>) => {
      school.refuses = false;
      expect(await typeIn(await desktop.firstWindow(), otherStudentId)).toMatchObject({ ok: true });
    },
  },
  {
    way: "signing out",
    clear: async (desktop: ElectronApplication) => {
      const page = await desktop.firstWindow();
      await signOutInSettings(desktop, page);
      await expect(await loginScreen(page)).toBeVisible();
    },
  },
]) {
  test(`${way} deletes the refusal record, and the next refusal waits 10 seconds again`, async ({
    desktopOptions, backendHandler, schoolHandler,
  }, testInfo) => {
    backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
    const school = fakeSchool();
    schoolHandler.respond = school.respond;
    const options = { ...desktopOptions, testKeystore: "available" as const };
    await savePassword(testInfo, options);
    const refusedAt = await refuse(testInfo, options, school, 3);
    await expect(refusalRecord(testInfo)).resolves.toBeDefined();

    await withDesktop(async (desktop) => {
      await expectSignedIn(await desktop.firstWindow());
      await expectNextTryIn(desktop, 5 * minute);
      await clear(desktop, school);
      await expect.poll(() => refusalRecord(testInfo).then(() => "kept", () => "deleted")).toBe("deleted");
      // Nothing is left to retry.
      const posts = school.passwordPosts;
      await advanceMainClock(desktop, 24 * hour);
      await delay(300);
      expect(school.passwordPosts).toBe(posts);
    }, testInfo, { ...options, mainClockStartsAt: refusedAt });

    // Start over from a saved password: the count begins at one.
    school.refuses = false;
    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      if (way === "signing out") await expect(await signInToSchool(page)).toHaveCount(0);
      else await expectSignedIn(page);
    }, testInfo, options);
    await refuse(testInfo, options, school, 1);
  });
}

test("a refused typed password is not counted", async ({ desktopOptions, backendHandler, schoolHandler }, testInfo) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  const school = fakeSchool();
  schoolHandler.respond = school.respond;
  const options = { ...desktopOptions, testKeystore: "available" as const };
  await savePassword(testInfo, options);
  await refuse(testInfo, options, school, 1);
  const record = () => readFile(desktopProfilePath(testInfo, "school-password-refusals.json"), "utf8");
  const counted = await record();
  school.passwordPosts = 0;

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expectSignedIn(page);
    // Typed passwords go out during a wait, whatever the saved one was refused for.
    expect(await typeIn(page, fakeStudentId, "mistyped")).toMatchObject({ ok: false, error: "invalid-credentials" });
    expect(school.passwordPosts).toBe(1);
    expect(await record()).toBe(counted);
  }, testInfo, { ...options, mainClockStartsAt: startsAt });
});

const portalPage = `<div id="service"><div id="service-1"><a href="https://stuinfosys.ntust.edu.tw/records">學籍資料</a></div></div>`;
const ssoLogin = "https://ssoam2.ntust.edu.tw/account/login?service=courses";

/** The sign-in page the school answers a wrong password with. */
function refusalPage(response: ServerResponse, status = 200, withForm = true, reason = "帳號或密碼錯誤") {
  response.writeHead(status, { "content-type": "text/html; charset=utf-8" }).end(
    `<div class="validation-summary-errors">${reason}</div>` +
    (withForm ? '<form id="loginForm" action="/account/login"><input name="Username"><input name="Password"></form>' : ""));
}

test("an SSO error without a form leaves the next automatic sign-in free to post, including after restart", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = teachingTermsBackend;
  const school = fakeSchool();
  const options = { ...desktopOptions, testKeystore: "available" as const };
  let expireScores = false;
  let withForm = false;
  let scorePosts = 0;
  const scoreSignIn = `${ssoLogin}-scores`;
  schoolHandler.respond = (request, response) => {
    const url = new URL(request.url ?? "/", "https://school");
    if (expireScores && request.headers["x-tigerduck-test-school-origin"] === "https://stuinfosys.ntust.edu.tw") {
      return response.writeHead(302, { location: scoreSignIn }).end();
    }
    if (request.method === "POST" && url.searchParams.get("service") === "courses-scores") {
      scorePosts += 1;
      request.resume();
      return refusalPage(response, 200, withForm);
    }
    return school.respond(request, response);
  };

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(await signInToSchool(page)).toHaveCount(0);
    expireScores = true;
    const scores = await visit(page, "歷年成績");
    const alert = scores.getByRole("alert");
    await expect(alert).toHaveText("伺服器回應無效");
    expect(scorePosts).toBe(1);

    await advanceMainClock(desktop, second);
    await scores.getByRole("button", { name: "重新整理", exact: true }).click();
    await expect.poll(() => scorePosts).toBe(2);
    await expect(alert).toHaveText("伺服器回應無效");
  }, testInfo, { ...options, mainClockStartsAt: startsAt });

  expireScores = false;
  school.passwordPosts = 0;
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expectSignedIn(page);
    // Restoration signs in to the school and reuses the saved Moodle token.
    expect(school.passwordPosts).toBe(1);

    expireScores = true;
    withForm = true;
    const scores = await visit(page, "歷年成績");
    await expect(scores.getByRole("alert")).toHaveText("登入失敗：帳號或密碼錯誤");
    expect(scorePosts).toBe(3);
  }, testInfo, { ...options, mainClockStartsAt: startsAt + second });

  expireScores = false;
  school.passwordPosts = 0;
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expectSignedIn(page);
    const scores = await visit(page, "歷年成績");
    await expect(scores.getByRole("alert")).toHaveText(refusedText);
    expect(school.passwordPosts).toBe(0);
    await expectPostAfter(desktop, school, 9 * second);
    expect(school.passwordPosts).toBe(1);
  }, testInfo, { ...options, mainClockStartsAt: startsAt + 2 * second });
});

test("a typed password keeps the sign-in error for an SSO error page without a form", async ({
  page, schoolHandler,
}) => {
  const accepting = fakeSchoolLogin();
  let posts = 0;
  schoolHandler.respond = (request, response) => {
    if (request.method === "POST" && request.url === "/account/login?service=courses") {
      posts += 1;
      request.resume();
      return refusalPage(response, 200, false);
    }
    return accepting(request, response);
  };

  const login = await signInToSchool(page);
  await expect(login.getByRole("alert")).toHaveText(refusedText);
  expect(posts).toBe(1);
});

/**
 * A signed-in app's school after every session ran out: the class table, scores and Moodle all
 * send the app back to sign in, and the portal still asks for the password. Password posts are
 * held until `release`, and every one is refused.
 */
function expiringSchool() {
  const accepting = fakeSchoolLogin({ portalPage });
  const refusing = fakeSchoolLogin({ portalPage, studentIds: [] });
  const held: (() => void)[] = [];
  const school = {
    expired: false,
    passwordPosts: 0,
    release: () => held.splice(0).forEach((answer) => answer()),
    respond: ((request, response) => {
      const url = new URL(request.url ?? "/", "https://school");
      if (!school.expired) return accepting(request, response);
      if (request.method === "POST" && url.pathname === "/account/login") {
        school.passwordPosts += 1;
        request.resume();
        held.push(() => refusalPage(response));
        return;
      }
      if (["/ChooseList/D01/D01", "/StuScoreQueryServ/", "/StuScoreQueryServ/StuScoreQuery/DisplayAll"].includes(url.pathname)) {
        return response.writeHead(302, { location: ssoLogin }).end();
      }
      if (url.pathname === "/webservice/rest/server.php") {
        request.resume();
        return response.writeHead(200, { "content-type": "application/json" })
          .end(JSON.stringify({ exception: "moodle_exception", errorcode: "invalidtoken" }));
      }
      return refusing(request, response);
    }) as RequestListener,
  };
  return school;
}

const teachingTermsBackend = withFakeTigerDuckLogin((request, response) => {
  if (request.url?.startsWith("/v3/semesters")) {
    return response.writeHead(200, { "content-type": "application/json" }).end("[]");
  }
  response.writeHead(404).end();
});

test("automatic sign-ins from every screen post the password one at a time, and stop at the first refusal", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = teachingTermsBackend;
  const school = expiringSchool();
  schoolHandler.respond = school.respond;
  const options = { ...desktopOptions, testKeystore: "available" as const };

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(await signInToSchool(page)).toHaveCount(0);
    const saved = await savedCredentials(testInfo);
    school.expired = true;
    const answers = page.evaluate(() => Promise.all([
      window.tigerDuck.getInformationSystem("zh", true),
      window.tigerDuck.refreshScoreHistory(),
      window.tigerDuck.refreshTimetable(),
      window.tigerDuck.refreshAssignments(),
    ]));
    await expect.poll(() => school.passwordPosts).toBe(1);
    // Every other sign-in waits for this one.
    await delay(1000);
    expect(school.passwordPosts).toBe(1);
    school.release();

    expect(await answers).toMatchObject([
      { error: "sign-in-failed" },
      { error: "sign-in-failed" },
      { status: "sign-in-failed" },
      { error: "sign-in-failed" },
    ]);
    expect(school.passwordPosts).toBe(1);
    expect(await savedCredentials(testInfo)).toBe(saved);
  }, testInfo, { ...options, mainClockStartsAt: startsAt });
});

test("a refusal that arrives after signing out is not recorded", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = teachingTermsBackend;
  const school = expiringSchool();
  schoolHandler.respond = school.respond;

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(await signInToSchool(page)).toHaveCount(0);
    school.expired = true;
    const answer = page.evaluate(() => window.tigerDuck.refreshTimetable().catch(() => undefined));
    await expect.poll(() => school.passwordPosts).toBe(1);
    await signOutInSettings(desktop, page);
    await expect(await loginScreen(page)).toBeVisible();
    school.release();
    // A refusal is saved before the answer comes back, so the answer is late enough to look.
    await answer;
    await expect(stat(desktopProfilePath(testInfo, "school-password-refusals.json")))
      .rejects.toMatchObject({ code: "ENOENT" });
  }, testInfo, { ...desktopOptions, testKeystore: "available", mainClockStartsAt: startsAt });
});

test("signing out while a sign-in is still on its way posts no password", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = teachingTermsBackend;
  const accepting = fakeSchoolLogin();
  let expired = false;
  let passwordPosts = 0;
  let release: (() => void) | undefined;
  schoolHandler.respond = (request, response) => {
    if (!expired) return void accepting(request, response);
    const url = new URL(request.url ?? "/", "https://school");
    if (request.method === "POST" && url.pathname === "/account/login") passwordPosts += 1;
    if (url.pathname === "/ChooseList/D01/D01") return void response.writeHead(302, { location: ssoLogin }).end();
    // The renewal's first visit is answered only after the sign-out.
    if (url.pathname === "/") release = () => void accepting(request, response);
    else void accepting(request, response);
  };

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(await signInToSchool(page)).toHaveCount(0);
    expired = true;
    const answer = page.evaluate(() => window.tigerDuck.refreshTimetable().catch(() => undefined));
    await expect.poll(() => release).toBeDefined();
    await signOutInSettings(desktop, page);
    // The click only starts the sign-out; a renewal answered before it ends is still signed in.
    await expect(await loginScreen(page)).toBeVisible();
    release!();
    // Any post would go out before the answer comes back.
    await answer;
    expect(passwordPosts).toBe(0);
  }, testInfo, { ...desktopOptions, testKeystore: "available" });
});

test("opening the information system during a wait keeps the school's SSO session", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = teachingTermsBackend;
  const accepting = fakeSchoolLogin({ portalPage });
  let expired = false;
  const scoreSignInCookies: string[] = [];
  schoolHandler.respond = (request, response) => {
    const url = new URL(request.url ?? "/", "https://school");
    if (expired && request.method === "POST" && url.pathname === "/account/login") {
      request.resume();
      return refusalPage(response);
    }
    if (expired && url.pathname === "/ChooseList/D01/D01") {
      return void response.writeHead(302, { location: ssoLogin }).end();
    }
    if (url.pathname.startsWith("/StuScoreQueryServ/")) {
      return void response.writeHead(302, { location: "https://ssoam2.ntust.edu.tw/account/login?service=scores" }).end();
    }
    if (url.searchParams.get("service") === "scores") scoreSignInCookies.push(request.headers.cookie ?? "");
    void accepting(request, response);
  };

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(await signInToSchool(page)).toHaveCount(0);
    expired = true;
    expect(await page.evaluate(() => window.tigerDuck.refreshTimetable())).toEqual({ status: "sign-in-failed" });
    expect(await page.evaluate(() => window.tigerDuck.getInformationSystem("zh", true)))
      .toMatchObject({ error: "sign-in-failed" });
    await page.evaluate(() => window.tigerDuck.refreshScoreHistory());
    expect(scoreSignInCookies.at(-1)).toContain("sso-session=yes");
  }, testInfo, { ...desktopOptions, testKeystore: "available", mainClockStartsAt: startsAt });
});

test("while the app waits, each screen shows what Mac shows", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = teachingTermsBackend;
  const school = fakeSchool();
  schoolHandler.respond = school.respond;
  const options = { ...desktopOptions, testKeystore: "available" as const };
  await savePassword(testInfo, options);
  const refusedAt = await refuse(testInfo, options, school, 3);
  school.passwordPosts = 0;

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expectSignedIn(page);
    // Mac keeps its class table, calendar and home quiet: cached data, with no sign-in prompt.
    for (const feature of ["首頁", "課表", "行事曆"]) {
      const main = await visit(page, feature);
      await expect(main.getByRole("button", { name: "重新整理", exact: true })).toBeVisible();
      await delay(500);
      // The calendar page also reports the public school calendar, which this test does not serve.
      await expect(main.getByRole("alert").filter({ hasNotText: "伺服器回應無效" })).toHaveCount(0);
      await expect(main.getByRole("button", { name: "重新登入", exact: true })).toHaveCount(0);
    }
    const more = await visit(page, "更多");
    await more.getByRole("button", { name: "校務系統", exact: true }).click();
    await expect(more.getByRole("heading", { name: "無法載入資訊系統", exact: true })).toBeVisible();
    await expect(more.getByRole("alert")).toHaveText(refusedText);
    await more.getByRole("button", { name: "重試", exact: true }).click();
    await expect(more.getByRole("alert")).toHaveText(refusedText);
    // Mac drops what a past term's refresh reports, so the class table says nothing about it.
    expect(await page.evaluate(() => window.tigerDuck.historicalTimetable("1141")))
      .toEqual({ status: "sign-in-failed" });
    expect(school.passwordPosts).toBe(0);
  }, testInfo, { ...options, mainClockStartsAt: refusedAt });
});

test("a retry sends nothing once a sign-in that was ahead of it has been accepted", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = teachingTermsBackend;
  const accepting = fakeSchoolLogin({ portalPage });
  let refuses = false;
  let passwordPosts = 0;
  let portalVisits = 0;
  let holdVisit = 0;
  let release: (() => void) | undefined;
  schoolHandler.respond = (request, response) => {
    const url = new URL(request.url ?? "/", "https://school");
    const password = request.method === "POST" && url.pathname === "/account/login";
    if (password) passwordPosts += 1;
    const answer = () => password && refuses
      ? (request.resume(), refusalPage(response)) : void accepting(request, response);
    if (url.pathname === "/student" && ++portalVisits === holdVisit) release = answer;
    else answer();
  };

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(await signInToSchool(page)).toHaveCount(0);
    const readInformationSystem = () => page.evaluate(() => window.tigerDuck.getInformationSystem("zh", true));
    refuses = true;
    expect(await readInformationSystem()).toEqual({ error: "sign-in-failed", reason: "帳號或密碼錯誤" });
    await expectNextTryIn(desktop, 10 * second);

    refuses = false;
    passwordPosts = 0;
    // The wait is over but its timer has yet to run: a sign-in starts first, and the portal answers
    // its second visit, the one inside the sign-in, only after the timer has run.
    await passTimeBeforeTimers(desktop, 10 * second);
    holdVisit = portalVisits + 2;
    const answer = readInformationSystem();
    await expect.poll(() => release).toBeDefined();
    await advanceMainClock(desktop, 10 * second);
    release!();
    expect(await answer).not.toHaveProperty("error");
    await delay(500);
    expect(passwordPosts).toBe(1);
  }, testInfo, { ...desktopOptions, testKeystore: "available", mainClockStartsAt: startsAt });
});

// Inside the term `fakeTeachingTerm` serves, so that the class table has the course.
const inCourseTerm = Date.parse("2026-03-02T09:00:00+08:00");
const ssoRejected = "校務系統 SSO 拒絕了 Moodle 授權，請確認您的帳號密碼。";
const ssoRejectedWith = (reason: string) => `校務系統 SSO 拒絕了 Moodle 授權：${reason}`;

/** The Moodle course, whose token can run out while the school refuses the saved password. */
function refusingCourse() {
  const course = fakeMoodleCourse({ language: "zh" });
  const school = {
    refuses: undefined as "every sign-in" | "Moodle's sign-in" | undefined,
    passwordPosts: 0,
    moodleCalls: 0,
    /** While set, Moodle answers only once it settles. */
    holdMoodle: undefined as Promise<void> | undefined,
    expireToken: () => { course.state.token = "expired-token-replacement"; },
    respond: ((request, response) => {
      const url = new URL(request.url ?? "/", "https://school");
      if (url.pathname === "/webservice/rest/server.php") {
        school.moodleCalls += 1;
        if (school.holdMoodle) return void school.holdMoodle.then(() => course.respond(request, response));
      }
      if (request.method === "POST" && url.pathname === "/account/login") {
        school.passwordPosts += 1;
        if (school.refuses === "every sign-in" ||
            (school.refuses && url.searchParams.get("service") === "moodle")) {
          request.resume();
          // Mac quotes the school's reason only when it names the password as wrong.
          return refusalPage(response, 200, true, "帳號或密碼輸入錯誤");
        }
      }
      return course.respond(request, response);
    }) as RequestListener,
  };
  return school;
}

/** Opens the course from the class table, once its overview has everything it asks Moodle for. */
async function openCourse(page: Page) {
  await page.getByRole("navigation").getByRole("button", { name: "課表", exact: true }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  const panel = page.getByRole("dialog");
  for (const entry of [/公告 1/, /教材 1/, /成績 1/, /成員 1/, /討論區 2/]) {
    await expect(panel.getByRole("button", { name: entry })).toBeVisible();
  }
  await expect(panel.getByText("課程簡介", { exact: true })).toBeVisible();
  return panel;
}

test("a Moodle page with nothing saved shows Mac's SSO message, and retrying during the wait posts nothing", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = fakeTeachingTerm;
  const school = refusingCourse();
  schoolHandler.respond = school.respond;

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(await signInToSchool(page)).toHaveCount(0);
    const panel = await openCourse(page);
    school.expireToken();
    school.refuses = "every sign-in";
    school.passwordPosts = 0;

    await panel.getByRole("button", { name: /公告 1/ }).click();
    await expect(panel.getByRole("alert")).toHaveText(ssoRejectedWith("帳號或密碼輸入錯誤"));
    await expect(panel.getByRole("button", { name: "重新登入", exact: true })).toHaveCount(0);
    await expect(panel.getByRole("progressbar")).toHaveCount(0);
    expect(school.passwordPosts).toBe(1);

    // Like Mac, a retry the wait holds back has no reason of the school's to quote.
    await panel.getByRole("button", { name: "重試", exact: true }).click();
    await expect(panel.getByRole("alert")).toHaveText(ssoRejected);
    expect(school.passwordPosts).toBe(1);

    school.refuses = undefined;
    await expectPostAfter(desktop, school, 10 * second);
    let answerMoodle!: () => void;
    school.holdMoodle = new Promise((resolve) => { answerMoodle = resolve; });
    const retry = panel.getByRole("button", { name: "重試", exact: true });
    await retry.click();
    // Like Mac, only the progress shows while the retry runs. The unseen button keeps the focus.
    await expect(panel.getByRole("progressbar")).toBeVisible();
    await expect(panel.getByRole("alert")).toHaveCount(0);
    await expect(retry).toBeFocused();
    school.holdMoodle = undefined;
    answerMoodle();
    await expect(panel).toContainText("Bulletin 1");
    await expect(panel.getByRole("alert")).toHaveCount(0);
    // The refusal, then the deadline try: school first, then harvesting the rejected token.
    expect(school.passwordPosts).toBe(3);
    // The focus goes back to the panel, so that its shortcuts still reach it.
    await expect(panel.getByRole("button", { name: "返回", exact: true })).toBeFocused();
  }, testInfo, { ...desktopOptions, testKeystore: "available", mainClockStartsAt: inCourseTerm });
});

test("the SSO message quotes the reason Moodle's own sign-in was refused with", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = fakeTeachingTerm;
  const school = refusingCourse();
  schoolHandler.respond = school.respond;

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(await signInToSchool(page)).toHaveCount(0);
    const panel = await openCourse(page);
    school.expireToken();
    school.refuses = "Moodle's sign-in";

    await panel.getByRole("button", { name: /公告 1/ }).click();
    await expect(panel.getByRole("alert")).toHaveText(ssoRejectedWith("帳號或密碼輸入錯誤"));
  }, testInfo, { ...desktopOptions, testKeystore: "available", mainClockStartsAt: inCourseTerm });
});

test("the school password retry still runs while Moodle renewal is paused", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = fakeTeachingTerm;
  const moodle = fakeMoodleCourse({ language: "zh" });
  let malformedMoodle = false;
  let schoolExpired = false;
  const school = { passwordPosts: 0 };
  schoolHandler.respond = (request, response) => {
    if (malformedMoodle && request.url === "/mobile-result") return response.end("<p>Unavailable</p>");
    if (schoolExpired && request.url === "/ChooseList/D01/D01") {
      return response.writeHead(302, { location: ssoLogin }).end();
    }
    if (schoolExpired && request.method === "POST" && request.url === "/account/login?service=courses") {
      school.passwordPosts++;
      if (school.passwordPosts === 1) {
        request.resume();
        return refusalPage(response);
      }
      schoolExpired = false;
    }
    return moodle.respond(request, response);
  };

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(await signInToSchool(page)).toHaveCount(0);
    const panel = await openCourse(page);
    moodle.state.token = "fixture-replacement-token";
    malformedMoodle = true;
    await panel.getByRole("button", { name: /公告 1/ }).click();
    await expect(panel.getByRole("alert")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    schoolExpired = true;
    await page.getByRole("button", { name: "重新整理", exact: true }).click();
    await expect.poll(() => school.passwordPosts).toBe(1);
    await expectPostAfter(desktop, school, 10 * second);
    expect(school.passwordPosts).toBe(2);
    await expect(page.getByRole("button", { name: /^Networks/ }).first()).toBeVisible();
  }, testInfo, { ...desktopOptions, testKeystore: "available", mainClockStartsAt: inCourseTerm });
});

/** No message about the refused password: not the old sign-in prompt, and not the SSO text. */
async function expectNoSignInMessage(panel: Locator) {
  await expect(panel.getByRole("alert")).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "重新登入", exact: true })).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "重試", exact: true })).toHaveCount(0);
  await expect(panel).not.toContainText("SSO");
}

test("the course panel, assignment list, announcement and member profile say nothing, as on Mac", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = fakeTeachingTerm;
  const school = refusingCourse();
  schoolHandler.respond = school.respond;

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(await signInToSchool(page)).toHaveCount(0);
    let panel = await openCourse(page);
    // Save the announcement list, so that its article can be opened during the wait.
    await panel.getByRole("button", { name: /公告 1/ }).click();
    await expect(panel).toContainText("Bulletin 1");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    school.expireToken();
    school.refuses = "every sign-in";
    school.passwordPosts = 0;

    // Opening the course again asks Moodle for everything, which finds the token run out.
    panel = await openCourse(page);
    await expect.poll(() => school.passwordPosts).toBe(1);
    await delay(1000);
    await expectNoSignInMessage(panel);

    // Refreshes the open page, and lets Moodle's answer reach it.
    async function refresh(calls = school.moodleCalls) {
      await panel.getByRole("button", { name: "返回", exact: true }).press("Control+r");
      await expect.poll(() => school.moodleCalls).toBeGreaterThan(calls);
      await delay(500);
    }
    await panel.getByRole("button", { name: /作業/ }).click();
    await refresh();
    await expectNoSignInMessage(panel);
    await page.keyboard.press("Escape");

    await panel.getByRole("button", { name: /公告 1/ }).click();
    // Opening the article can refresh the announcement list before the shortcut runs.
    const beforeArticle = school.moodleCalls;
    await panel.getByRole("button", { name: /Bulletin 1/ }).click();
    await expect(panel).toContainText("Article 1");
    await refresh(beforeArticle);
    await expect(panel).toContainText("Article 1");
    await expectNoSignInMessage(panel);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");

    // The profile was never saved. Mac still shows what the member list knows.
    await panel.getByRole("button", { name: /成員 1/ }).click();
    await panel.getByRole("button", { name: /Student 1/ }).click();
    await expect(panel.getByRole("definition").first()).toHaveText("B00015101");
    await delay(500);
    await expectNoSignInMessage(panel);
    expect(school.passwordPosts).toBe(1);
  }, testInfo, { ...desktopOptions, testKeystore: "available", mainClockStartsAt: inCourseTerm });
});

test("a Moodle page with saved content keeps it and notes the failed update for 3 seconds, as on Mac", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = fakeTeachingTerm;
  const school = refusingCourse();
  schoolHandler.respond = school.respond;

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(await signInToSchool(page)).toHaveCount(0);
    await page.clock.install();
    const panel = await openCourse(page);
    const pages = [
      { path: [/教材 1/], content: "Section 1" },
      { path: [/成績 1/], content: "Quiz 1" },
      { path: [/成員 1/], content: "Student 1" },
      { path: [/討論區 2/], content: "General 1" },
      { path: [/討論區 2/, /Lab forum/], content: "Discussion 1" },
      { path: [/討論區 2/, /Lab forum/, /Discussion 1/], content: "Reply body 1", refreshesOnOpen: true },
      { path: [/公告 1/], content: "Bulletin 1" },
    ];
    async function open({ path, content }: (typeof pages)[number]) {
      for (const name of path) await panel.getByRole("button", { name }).click();
      await expect(panel).toContainText(content);
    }
    async function close({ path }: (typeof pages)[number]) {
      for (let depth = 0; depth < path.length; depth += 1) await page.keyboard.press("Escape");
      await expect(panel.getByRole("button", { name: /教材 1/ })).toBeVisible();
    }
    for (const entry of pages) {
      await open(entry);
      await close(entry);
    }
    school.expireToken();
    school.refuses = "every sign-in";
    school.passwordPosts = 0;
    // Hold the page's timers, so that only the test moves the note's three seconds on.
    // Ten seconds of slack: pauseAt fails once real time has passed the requested instant.
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 10_000));
    await page.evaluate(() => {
      let noteTimers = 0;
      window.setTimeout = new Proxy(window.setTimeout, {
        apply(target, receiver, args) {
          if (args[1] === 3000) noteTimers++;
          return Reflect.apply(target, receiver, args);
        },
      });
      Reflect.set(window, "testMoodleNoteTimers", () => noteTimers);
    });
    const noteTimers = () => page.evaluate(() => (Reflect.get(window, "testMoodleNoteTimers") as () => number)());

    const note = panel.getByRole("button", { name: "無法更新", exact: true });
    for (const entry of pages) {
      await test.step(entry.content, async () => {
        await open(entry);
        // Let a page's opening read supply the first failure before testing manual refresh.
        if (!entry.refreshesOnOpen) await page.keyboard.press("Control+r");
        await expect(note).toBeVisible();
        await expect(panel).toContainText(entry.content);
        await expectNoSignInMessage(panel);

        await note.click();
        await expect(note).toHaveCount(0);

        const timersBeforeRefresh = await noteTimers();
        await page.keyboard.press("Control+r");
        await expect(note).toBeVisible();
        await expect.poll(noteTimers).toBeGreaterThan(timersBeforeRefresh);
        await page.clock.runFor(2999);
        await expect(note).toBeVisible();
        await page.clock.runFor(1);
        await expect(note).toHaveCount(0);
        await close(entry);
      });
    }
    // A failure that came before the page was opened raises no note.
    await open(pages[0]);
    await delay(500);
    await expect(note).toHaveCount(0);
    // Every one of these refreshes found the token run out, and only the first posted the password.
    expect(school.passwordPosts).toBe(1);
  }, testInfo, { ...desktopOptions, testKeystore: "available", mainClockStartsAt: inCourseTerm });
});

test("a discussion list and a thread with nothing saved show the SSO message, as on Mac", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = fakeTeachingTerm;
  const school = refusingCourse();
  schoolHandler.respond = school.respond;

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(await signInToSchool(page)).toHaveCount(0);
    const panel = await openCourse(page);
    // Save one forum's discussion list, but none of its threads and nothing of the other forum.
    await panel.getByRole("button", { name: /討論區 2/ }).click();
    await panel.getByRole("button", { name: /Lab forum/ }).click();
    await expect(panel).toContainText("Discussion 1");
    await page.keyboard.press("Escape");
    school.expireToken();
    school.refuses = "every sign-in";
    school.passwordPosts = 0;

    const message = panel.getByRole("alert");
    const retry = panel.getByRole("button", { name: "重試", exact: true });
    await panel.getByRole("button", { name: /General 1/ }).click();
    await expect(message).toHaveText(ssoRejectedWith("帳號或密碼輸入錯誤"));
    await expect(retry).toHaveCount(1);
    // Mac's warning sign is on a list with nothing saved, and not under a discussion's posts.
    const warningSign = panel.locator(".moodle-first-load-failure > svg");
    await expect(warningSign).toHaveCount(1);
    await page.keyboard.press("Escape");

    await panel.getByRole("button", { name: /Lab forum/ }).click();
    await panel.getByRole("button", { name: /Discussion 1/ }).click();
    await expect(message).toHaveText(ssoRejected);
    await expect(warningSign).toHaveCount(0);
    await retry.click();
    await expect(message).toHaveText(ssoRejected);
    await expect(panel.getByRole("progressbar")).toHaveCount(0);
    expect(school.passwordPosts).toBe(1);
    await expect(panel.getByRole("button", { name: "重新登入", exact: true })).toHaveCount(0);
  }, testInfo, { ...desktopOptions, testKeystore: "available", mainClockStartsAt: inCourseTerm });
});

// Mac's StoredPasswordRetry: when a refusal wait expires the app signs in to the school again
// first, then checks Moodle (reusing a valid token, harvesting a rejected one), and only then
// forgets the refusals — in-process and after a restart alike.
for (const restart of [false, true]) {
  test(`a Moodle-only refusal is retried school-first at the deadline, restart=${restart}`, async ({
    desktopOptions, backendHandler, schoolHandler,
  }, testInfo) => {
    backendHandler.respond = fakeTeachingTerm;
    const school = refusingCourse();
    const posts: string[] = [];
    schoolHandler.respond = (request, response) => {
      const url = new URL(request.url ?? "/", "https://school");
      if (request.method === "POST" && url.pathname === "/account/login") {
        posts.push(url.searchParams.get("service") === "moodle" ? "moodle" : "school");
      }
      return school.respond(request, response);
    };
    const options = { ...desktopOptions, testKeystore: "available" as const, mainClockStartsAt: inCourseTerm };

    async function observeDeadline(desktop: ElectronApplication, panel: Locator) {
      await expectSignedIn(await desktop.firstWindow());
      await expectNextTryIn(desktop, 6 * second);
      school.refuses = undefined;
      await advanceMainClock(desktop, 6 * second - 1);
      await delay(350);
      expect(posts).toEqual(["moodle"]);
      await advanceMainClock(desktop, 1);
      await expect.poll(() => posts.length).toBe(3);
      expect(posts).toEqual(["moodle", "school", "moodle"]);
      await expectSignedIn(await desktop.firstWindow());
      const retry = panel.getByRole("button", { name: "重試", exact: true });
      if (await panel.getByText("Bulletin 1").first().isVisible().catch(() => false)) {
        // The renewed sign-in already refreshed the open panel.
      } else if (await retry.isVisible()) await retry.click();
      else await panel.getByRole("button", { name: /公告 1/ }).click();
      await expect(panel).toContainText("Bulletin 1");
      expect(posts).toHaveLength(3);
    }

    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      await expect(await signInToSchool(page)).toHaveCount(0);
      const panel = await openCourse(page);
      school.expireToken();
      school.refuses = "Moodle's sign-in";
      posts.length = 0;
      await panel.getByRole("button", { name: /公告 1/ }).click();
      await expect(panel.getByRole("alert")).toHaveText(ssoRejectedWith("帳號或密碼輸入錯誤"));
      expect(posts).toEqual(["moodle"]);
      await expectNextTryIn(desktop, 10 * second);
      await advanceMainClock(desktop, 4 * second);
      await delay(350);
      expect(posts).toEqual(["moodle"]);
      if (!restart) await observeDeadline(desktop, panel);
    }, testInfo, options);

    if (restart) {
      await withDesktop(async (desktop) => {
        const page = await desktop.firstWindow();
        await expectSignedIn(page);
        const panel = await openCourse(page);
        await observeDeadline(desktop, panel);
      }, testInfo, { ...options, mainClockStartsAt: inCourseTerm + 4 * second });
    }
  });
}
