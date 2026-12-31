import { decodeTimetableShare } from "../src/shared/timetable-share";
import type { ElectronApplication, Page } from "@playwright/test";
import { createHash } from "node:crypto";
import type { RequestListener } from "node:http";
import { text } from "node:stream/consumers";
import { dirname, join } from "node:path";
import { copyFile, mkdir, readFile, writeFile, stat } from "node:fs/promises";
import { desktopProfilePath, withDesktop } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";
import { fakePassword, fakeSchoolLogin, fakeStudentId, withFakeTigerDuckLogin } from "./fixtures/school-login";
import { advanceMainClock, mainClockWaits } from "./fixtures/main-clock";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { openSettings, signOutInSettings } from "./fixtures/settings";
import { loginScreen, signInToSchool, skipStartupLogin } from "./fixtures/sign-in";
import { withTeachingTerm } from "./fixtures/course-changes";
import { openCourseEditor, fakeTimetable, timetableCourseNo as courseNo, timetableSemester as semester } from "./fixtures/timetable";
import { quiet, switchAwayAndBack } from "./fixtures/window-return";

test.use({ systemLanguages: ["en-US"] });

const persistedSessionTest = test.extend({
  desktopOptions: async ({ desktopOptions }, use) => {
    await use({ ...desktopOptions, testKeystore: "available" });
  },
});

const offlineMessage = "Unable to connect. Please check your network connection.";

test.beforeEach(({ backendHandler }) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
});

async function signIn(page: Page) {
  await expect(await signInToSchool(page)).toHaveCount(0);
  await openClassTable(page);
}

async function openClassTable(page: Page) {
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
}

/** Like the Mac app, "no network" shows in the status dot's details. */
async function expectOffline(page: Page) {
  await page.getByRole("button", { name: "Sync status" }).click();
  await expect(page.getByText(offlineMessage, { exact: true })).toBeVisible({ timeout: 12_000 });
  await page.keyboard.press("Escape");
}

test("an empty timetable shows loading until the school answers each roster query", async ({
  page, schoolHandler, backendHandler,
}) => {
  const queries: unknown[] = [];
  backendHandler.respond = withTeachingTerm(semester, async (request, response) => {
    if (request.url !== "/v4/calendar/course-changes") return response.writeHead(404).end();
    const body = await text(request);
    queries.push(body && JSON.parse(body));
    return response.end(JSON.stringify({ term: semester, version: "empty", unchanged: false, changes: [] }));
  });
  const school = fakeTimetable("Distributed Systems");
  let emptyRoster = true;
  let gate = Promise.withResolvers<void>();
  schoolHandler.respond = async (request, response) => {
    if (request.url === "/ChooseList/D01/D01") {
      await gate.promise;
      if (emptyRoster) return response.end("<table><tr><th>Course number</th></tr></table>");
    }
    return school(request, response);
  };
  const loading = page.getByRole("status").filter({ hasText: /Loading/ });
  const empty = page.getByText("No courses in this semester", { exact: true });
  try {
    await signIn(page);
    await expect(loading).toBeVisible();
    await expect(empty).toBeHidden();
    gate.resolve();
    await expect(empty).toBeVisible();
    // The shared text names the Mac shortcut; here the key is Ctrl+R.
    await expect(page.getByText("Ctrl+R fetches the latest course list from the NTUST portal.", { exact: true }))
      .toBeVisible();
    await expect(loading).toBeHidden();

    await expect.poll(() => queries[0]).toEqual({ term: semester, courses: [], kinds: ["assessment", "online"] });
    emptyRoster = false;
    gate = Promise.withResolvers<void>();
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await expect(loading).toHaveText("Loading 123-2…");
    await expect(empty).toBeHidden();
    gate.resolve();
    await expect(page.getByRole("table").getByText("Distributed Systems").first()).toBeVisible();
    await expect.poll(() => queries).toContainEqual({
      term: semester, courses: [courseNo], kinds: ["assessment", "online"],
    });
    await expect(loading).toBeHidden();
  } finally {
    gate.resolve();
  }
});

test("current timetable retries a disconnected roster and can hurry another wait", async ({
  desktopOptions, schoolHandler,
}, testInfo) => {
  const original = fakeTimetable("Software Engineering");
  const updated = fakeTimetable("Distributed Systems", { courseNo: "CS2345678" });
  let disconnect = false;
  let changed = false;
  let reads = 0;
  let posts = 0;
  schoolHandler.respond = (request, response) => {
    if (request.method === "POST" && request.url?.startsWith("/account/login")) posts += 1;
    if (request.url === "/ChooseList/D01/D01") {
      reads += 1;
      if (disconnect) return void response.destroy();
    }
    return (changed ? updated : original)(request, response);
  };
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await signIn(page);
    const cached = page.getByRole("table").getByRole("button", { name: /^Software Eng/ }).first();
    await expect(cached).toBeVisible();
    const refresh = page.getByRole("button", { name: "Refresh", exact: true });
    await expect(refresh).toBeEnabled();
    const initial = reads;
    const initialPosts = posts;
    disconnect = true;
    await refresh.click();
    await expect.poll(() => mainClockWaits(desktop)).toContain(1000);
    await expect(cached).toBeVisible();
    await advanceMainClock(desktop, 999);
    expect(reads).toBe(initial + 1);
    disconnect = false;
    changed = true;
    await advanceMainClock(desktop, 1);
    await expect(page.getByText("Distributed Systems").first()).toBeVisible();
    expect(reads).toBe(initial + 2);

    disconnect = true;
    await refresh.click();
    await expect.poll(() => mainClockWaits(desktop)).toContain(1000);
    disconnect = false;
    changed = false;
    await refresh.click();
    await expect(cached).toBeVisible();
    expect(reads).toBe(initial + 4);
    expect(posts).toBe(initialPosts);

    const status = page.getByRole("button", { name: "Sync status", exact: true });
    const progress = page.getByRole("status", { name: "Sync status", exact: true });
    disconnect = true;
    await refresh.click();
    for (const [attempt, delay] of [1000, 3000, 5000].entries()) {
      await expect.poll(() => reads).toBe(initial + 5 + attempt);
      await expect.poll(() => mainClockWaits(desktop)).toContain(delay);
      await expect(cached).toBeVisible();
      await expect(progress).toHaveAccessibleDescription("Syncing…");
      await expect(status).toHaveCount(0);
      await advanceMainClock(desktop, delay);
    }
    await expect(status).toHaveAccessibleDescription("Failed");
    await expect(cached).toBeVisible();
    expect(reads).toBe(initial + 8);
    expect(posts).toBe(initialPosts);
  }, testInfo, { ...desktopOptions, mainClockStartsAt: Date.UTC(2026, 11, 13) });
});

test("a dropped roster after a saved-password renewal ends the refresh without replay", async ({
  desktopOptions, schoolHandler,
}, testInfo) => {
  const original = fakeTimetable("Software Engineering");
  const renewed = fakeTimetable("Distributed Systems", { selectionCookie: "selection=renewed" });
  let expired = false;
  let reads = 0;
  let posts = 0;
  schoolHandler.respond = (request, response) => {
    if (request.method === "POST" && request.url === "/account/login?service=courses") posts += 1;
    if (request.url === "/ChooseList/D01/D01") {
      reads += 1;
      if (expired && request.headers.cookie === "selection=renewed") return void response.destroy();
    }
    return (expired ? renewed : original)(request, response);
  };
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await signIn(page);
    const cached = page.getByRole("table").getByRole("button", { name: /^Software Eng/ }).first();
    await expect(cached).toBeVisible();
    const refresh = page.getByRole("button", { name: "Refresh", exact: true });
    await expect(refresh).toBeEnabled();
    const initialReads = reads;
    const initialPosts = posts;
    expired = true;
    await refresh.click();
    await expect.poll(() => reads).toBe(initialReads + 2);
    await expect.poll(() => posts).toBe(initialPosts + 1);
    await expect(page.getByRole("button", { name: "Sync status", exact: true })).toHaveAccessibleDescription("Failed");
    await expect(cached).toBeVisible();
    await advanceMainClock(desktop, 9000);
    expect(reads).toBe(initialReads + 2);
    expect(posts).toBe(initialPosts + 1);
  }, testInfo, { ...desktopOptions, testKeystore: "available", mainClockStartsAt: Date.UTC(2026, 11, 13) });
});

test("historical timetable retries a disconnected transcript and keeps its roster through exhaustion", async ({
  desktopOptions, schoolHandler,
}, testInfo) => {
  const school = fakeTimetable("Current", { historical: true });
  let disconnect = true;
  let reads = 0;
  let posts = 0;
  schoolHandler.respond = (request, response) => {
    if (request.method === "POST" && request.url?.startsWith("/account/login")) posts += 1;
    if (request.url === "/StuScoreQueryServ/StuScoreQuery/DisplayAll") {
      reads += 1;
      if (disconnect) return void response.destroy();
    }
    return school(request, response);
  };
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await openHistoricalSemester(page);
    const refresh = page.getByRole("button", { name: "Refresh", exact: true });
    const alert = page.getByRole("alert").filter({ hasText: "Couldn't refresh" });
    const course = page.getByRole("table").getByRole("button", { name: /Algorithms/ }).first();
    const progress = page.getByRole("status", { name: "Sync status", exact: true });
    await expect.poll(() => mainClockWaits(desktop)).toContain(1000);
    await expect(progress).toHaveAccessibleDescription("Syncing…");
    await expect(page.getByRole("status").filter({ hasText: "Loading 122-2" })).toBeVisible();
    await expect(alert).toBeHidden();
    const initialPosts = posts;
    disconnect = false;
    await refresh.click();
    await expect(course).toBeVisible();
    expect(reads).toBe(2);

    disconnect = true;
    await refresh.click();
    for (const [attempt, delay] of [1000, 3000, 5000].entries()) {
      await expect.poll(() => reads).toBe(3 + attempt);
      await expect.poll(() => mainClockWaits(desktop)).toContain(delay);
      await expect(course).toBeVisible();
      await expect(progress).toHaveAccessibleDescription("Syncing…");
      await expect(alert).toBeHidden();
      await advanceMainClock(desktop, delay);
    }
    await expect(alert).toBeVisible();
    await expect(course).toBeVisible();
    expect(reads).toBe(6);
    expect(posts).toBe(initialPosts);

    await refresh.click();
    await expect.poll(() => mainClockWaits(desktop)).toContain(1000);
    await signOutInSettings(desktop, page);
    await expect(course).toHaveCount(0);
    await advanceMainClock(desktop, 9000);
    expect(reads).toBe(7);
    expect(posts).toBe(initialPosts);
  }, testInfo, { ...desktopOptions, mainClockStartsAt: Date.UTC(2026, 11, 13) });
});

test("refresh joins a recovered historical transcript while its course details are still loading", async ({
  desktopOptions, schoolHandler,
}, testInfo) => {
  const school = fakeTimetable("Current", { historical: true });
  const updated = fakeTimetable("Current", { historical: true, secondHistoricalCourse: true });
  const details = Promise.withResolvers<void>();
  let loadingDetails = false;
  let reads = 0;
  let changed = false;
  schoolHandler.respond = async (request, response) => {
    if (request.url === "/StuScoreQueryServ/StuScoreQuery/DisplayAll") {
      reads += 1;
      if (reads === 1) return response.destroy();
    }
    if (reads === 2 && request.url === "/QueryCourse/api//courses" && !loadingDetails) {
      loadingDetails = true;
      await details.promise;
    }
    return (changed ? updated : school)(request, response);
  };
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    const refresh = page.getByRole("button", { name: "Refresh", exact: true });
    try {
      await openHistoricalSemester(page);
      await expect.poll(() => mainClockWaits(desktop)).toContain(1000);
      expect(reads).toBe(1);
      // Let the retry win the race with Refresh, but keep the semester load in flight.
      await advanceMainClock(desktop, 1000);
      await expect.poll(() => loadingDetails).toBe(true);
      await expect(page.getByRole("status").filter({ hasText: "Loading 122-2" })).toBeVisible();
      await refresh.click();
    } finally {
      details.resolve();
    }
    await expect(page.getByRole("button", { name: /Algorithms/ })).toContainText("IB-201");
    expect(reads).toBe(2);

    changed = true;
    await refresh.click();
    await expect(page.getByRole("button", { name: /^Systems/ })).toBeVisible();
    expect(reads).toBe(3);
  }, testInfo, { ...desktopOptions, mainClockStartsAt: Date.UTC(2026, 11, 13) });
});

test("a failed historical query replaces its loading state with the refresh error", async ({ page, schoolHandler }) => {
  const school = fakeTimetable("Software Engineering", { historical: true });
  const gate = Promise.withResolvers<void>();
  schoolHandler.respond = async (request, response) => {
    if (request.url?.startsWith("/StuScoreQueryServ/StuScoreQuery/DisplayAll")) {
      await gate.promise;
      return response.writeHead(500).end();
    }
    return school(request, response);
  };
  try {
    await signIn(page);
    await page.getByRole("button", { name: "Semester 1232" }).click();
    await page.getByRole("menuitem", { name: "1222", exact: true }).click();
    const loading = page.getByRole("status").filter({ hasText: "Loading 122-2…" });
    await expect(loading).toBeVisible();
    gate.resolve();
    await expect(page.getByRole("alert").filter({ hasText: "Couldn't refresh" })).toBeVisible();
    await expect(loading).toBeHidden();
    await expect(page.getByText("No courses in this semester")).toBeHidden();
    await page.getByRole("button", { name: "Sync status" }).click();
    const details = page.getByRole("group", { name: "Sync status" });
    const gradeSystem = details.getByRole("term").filter({ hasText: "Grade system" }).locator("..");
    await expect(gradeSystem.getByRole("definition")).toHaveText("Failed");
  } finally {
    gate.resolve();
  }
});

test("a historical semester stays visible when its roster cache cannot be saved", async ({ page, schoolHandler }, testInfo) => {
  schoolHandler.respond = fakeTimetable("Current", { historical: true });
  await signIn(page);
  // A directory at the cache file path prevents LocalCache from updating the roster.
  await mkdir(desktopProfilePath(testInfo, "feature-cache/personal/timetable/historical-rosters.json"), { recursive: true });
  await page.getByRole("button", { name: "Semester 1232" }).click();
  await page.getByRole("menuitem", { name: "1222", exact: true }).click();
  await expect(page.getByRole("button", { name: /Algorithms/ })).toContainText("IB-201");
});

test("viewing a past semester updates the grade system status from the transcript", async ({ page, schoolHandler }) => {
  schoolHandler.respond = fakeTimetable("Current", { historical: true });
  await signIn(page);
  await page.getByRole("button", { name: "Semester 1232" }).click();
  await page.getByRole("menuitem", { name: "1222", exact: true }).click();
  await expect(page.getByRole("button", { name: /Algorithms/ })).toContainText("IB-201");

  await page.getByRole("button", { name: "Sync status" }).click();
  const details = page.getByRole("group", { name: "Sync status" });
  const gradeSystem = details.getByRole("term").filter({ hasText: "Grade system" }).locator("..");
  await expect(gradeSystem.getByRole("definition")).toHaveText("OK");
});

function fakeScoreSession({ bounce = "sso", expiresAgain = false, sharedCookies = false }: {
  bounce?: "sso" | "loop" | "other-host" | "same-origin" | "inline";
  expiresAgain?: boolean;
  sharedCookies?: boolean;
} = {}) {
  const school = fakeTimetable("Current", { historical: true });
  const scoreRoot = "/StuScoreQueryServ/";
  const transcript = scoreRoot + "StuScoreQuery/DisplayAll";
  const login = "/account/login?service=score";
  const ssoLogin = "https://ssoam2.ntust.edu.tw" + login;
  const unlistedRedirect = "https://unlisted.ntust.edu.tw/unlisted-score";
  const landing = scoreRoot + "Landing";
  const requests: Array<[string, string]> = [];
  const rosterCookies: string[] = [];
  let signedIn = false;
  const respond: typeof school = async (request, response) => {
    const cookie = request.headers.cookie ?? "";
    if (request.url === "/ChooseList/D01/D01") {
      rosterCookies.push(cookie);
      if (sharedCookies) {
        response.setHeader("Set-Cookie", "selection-shared=keep; Domain=ntust.edu.tw; Path=" + scoreRoot + "; Secure");
      }
    }
    if (request.url === "/unlisted-score") {
      requests.push(["unlisted host", cookie]);
      return response.end("Unlisted host");
    }
    if (request.url === transcript) {
      requests.push(["transcript", cookie]);
      if (signedIn && !expiresAgain) return school(request, response);
      response.setHeader("Set-Cookie", [
        "score=stale; Path=/; Secure",
        "transcript=stale; Path=" + transcript + "; Secure",
        ...(sharedCookies ? ["score-shared=stale; Domain=ntust.edu.tw; Path=" + scoreRoot + "; Secure"] : []),
      ]);
      if (bounce === "loop") return response.writeHead(302, { location: "https://ssoam2.ntust.edu.tw/score-return" }).end();
      if (bounce === "same-origin") return response.writeHead(302, { location: landing }).end();
      if (bounce === "inline" || signedIn) {
        return response.end('<form id="loginForm"><input name="Username"><input name="Password"></form>');
      }
      return response.writeHead(302, { location: bounce === "sso" ? ssoLogin : unlistedRedirect }).end();
    }
    if (request.url === "/score-return") {
      return response.writeHead(302, { location: "https://stuinfosys.ntust.edu.tw" + transcript }).end();
    }
    if (request.url === landing) {
      requests.push(["score landing", cookie]);
      return response.end("<h1>Score landing page</h1>");
    }
    if (request.url === scoreRoot) {
      requests.push(["score login", cookie]);
      if (signedIn) {
        response.setHeader("Set-Cookie", "score=fresh; Path=/; Secure");
        return response.end("Score home");
      }
      if (cookie !== (sharedCookies ? "selection-shared=keep" : "")) return response.writeHead(403).end();
      return response.writeHead(302, { location: ssoLogin }).end();
    }
    if (request.method === "POST" && request.url === login) {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      const fields = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
      if (fields.get("Username") !== fakeStudentId || fields.get("Password") !== fakePassword) {
        return response.writeHead(403).end();
      }
      requests.push(["submit login", ""]);
      signedIn = true;
      return response.writeHead(302, { location: "https://stuinfosys.ntust.edu.tw" + scoreRoot }).end();
    }
    return school(request, response);
  };
  return { respond, requests, rosterCookies };
}

/**
 * Passes the last millisecond of a password wait. The renewed sign-in then starts a TigerSync pass,
 * which disables Refresh for a moment, and a click landing in that moment does nothing. So this
 * waits for that pass to end.
 */
function passwordWaitEnder(backendHandler: { respond: RequestListener }) {
  let syncPasses = 0;
  backendHandler.respond = withFakeTigerDuckLogin((request, response) => {
    if (request.url === "/v4/sync/full") syncPasses += 1;
    return response.writeHead(404).end();
  });
  return async (desktop: ElectronApplication, page: Page) => {
    const before = syncPasses;
    await advanceMainClock(desktop, 1);
    await expect.poll(() => syncPasses).toBeGreaterThan(before);
    await expect.poll(() => page.evaluate(async () => (await window.tigerDuck.getSyncStatus()).syncing)).toBe(false);
  };
}

for (const roster of ["empty", "populated"] as const) {
  test(`a past timetable with an ${roster === "empty" ? "empty" : "existing"} roster stays visible during a saved password wait`, async ({
    desktopOptions, backendHandler, schoolHandler,
  }, testInfo) => {
    const endPasswordWait = passwordWaitEnder(backendHandler);
    const school = fakeTimetable("Current", { historical: true });
    const recovered = fakeTimetable("Current", { historical: true, secondHistoricalCourse: true });
    let phase: "initial" | "refused" | "recovered" = "initial";
    let scoreReads = 0;
    let scorePosts = 0;
    let coursePosts = 0;
    const scoreRoot = "/StuScoreQueryServ/";
    const scoreLogin = "/account/login?service=score";
    const signInForm = '<form id="loginForm"><input name="Username"><input name="Password"></form>';
    schoolHandler.respond = (request, response) => {
      if (request.url === scoreRoot + "StuScoreQuery/DisplayAll") {
        scoreReads += 1;
        if (phase === "refused") return response.end(signInForm);
        if (phase === "initial" && roster === "empty") {
          return response.end(`<div class="box"><div class="box-header"><h2>歷年學業成績列表</h2></div>
            <table><tr><td>1</td><td>1212</td><td>CS7654321</td><td>Algorithms</td><td>3</td>
            <td>A</td><td></td><td></td><td>N</td></tr></table></div>`);
        }
      }
      if (request.url === scoreRoot && phase === "refused") {
        return response.writeHead(302, { location: "https://ssoam2.ntust.edu.tw" + scoreLogin }).end();
      }
      if (request.method === "POST" && request.url === scoreLogin) {
        scorePosts += 1;
        request.resume();
        return response.end(signInForm);
      }
      if (request.method === "POST" && request.url === "/account/login?service=courses") coursePosts += 1;
      if (request.url === "/ChooseList/D01/D01" && phase === "refused") return response.writeHead(400).end();
      return (phase === "recovered" ? recovered : school)(request, response);
    };

    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      await openHistoricalSemester(page);
      const algorithms = page.getByRole("button", { name: /Algorithms/ });
      const empty = page.getByText("No courses in this semester", { exact: true });
      const cached = roster === "empty" ? empty : algorithms;
      if (roster === "empty") await expect(empty).toBeVisible();
      else await expect(algorithms).toContainText("IB-201");
      const refresh = page.getByRole("button", { name: "Refresh", exact: true });
      const status = page.getByRole("button", { name: "Sync status" });
      const details = page.getByRole("group", { name: "Sync status" });
      const sourceStatus = (name: string) => details.getByRole("term").filter({ hasText: name })
        .locator("..").getByRole("definition");
      const expectHeldTimetable = async () => {
        await expect(refresh).toBeEnabled();
        await status.click();
        await expect(details.getByText("Syncing…", { exact: true })).toBeHidden();
        await expect(sourceStatus("Course selection")).toHaveText("Failed");
        await expect(sourceStatus("Grade system")).toHaveText("OK");
        await page.keyboard.press("Escape");
        await expect(cached).toBeVisible();
        await expect(page.getByRole("alert").filter({ hasText: "Couldn't refresh" })).toHaveCount(0);
        await expect(page.getByRole("button", { name: "Sign in again", exact: true })).toHaveCount(0);
      };

      const initialCoursePosts = coursePosts;
      phase = "refused";
      await refresh.click();
      await expect.poll(() => scorePosts).toBe(1);
      await expectHeldTimetable();

      await advanceMainClock(desktop, 9_999);
      const readsBeforeRefresh = scoreReads;
      await refresh.click();
      await expect.poll(() => scoreReads).toBeGreaterThan(readsBeforeRefresh);
      await expectHeldTimetable();
      expect(scorePosts).toBe(1);
      expect(coursePosts).toBe(initialCoursePosts);

      phase = "recovered";
      await endPasswordWait(desktop, page);
      expect(coursePosts).toBe(initialCoursePosts + 1);
      await refresh.click();
      await expect(page.getByRole("button", { name: /^Systems/ })).toBeVisible();
      await expect(algorithms).toBeVisible();
      await expect(empty).toBeHidden();
      await status.click();
      await expect(sourceStatus("Grade system")).toHaveText("OK");
      expect(scorePosts).toBe(1);
    }, testInfo, { ...desktopOptions, testKeystore: "available", mainClockStartsAt: Date.UTC(2026, 11, 13) });
  });
}

async function openHistoricalSemester(page: Page) {
  await signIn(page);
  await expect(page.getByRole("table", { name: "Class table" }).getByText("Current").first()).toBeVisible();
  await page.getByRole("button", { name: "Semester 1232" }).click();
  await page.getByRole("menuitem", { name: "1222", exact: true }).click();
}

for (const { name, service, path, courseNo } of [
  { name: "roster", service: "https://courseselection.ntust.edu.tw", path: "/ChooseList/D01/D01", courseNo: "CS1234567" },
  { name: "transcript", service: "https://stuinfosys.ntust.edu.tw", path: "/StuScoreQueryServ/StuScoreQuery/DisplayAll", courseNo: "CS7654321" },
]) {
  persistedSessionTest(`the ${name} follows a silent SSO return without signing in again`, async ({ page, schoolHandler }) => {
    const sso = "https://ssoam2.ntust.edu.tw";
    const school = fakeTimetable("Current", { historical: true });
    const returned = fakeTimetable("Current", { historical: true, selectionCookie: "selection=returned" });
    schoolHandler.respond = school;
    await signIn(page);
    await expect(page.getByRole("table", { name: "Class table" }).getByText("Current").first()).toBeVisible();
    // The page draws its saved copy while its own refresh is still under way, and a later refresh
    // joins that one, with the answers it already has. Asking now returns once that one has ended.
    expect(await page.evaluate(() => window.tigerDuck.refreshTimetable())).toMatchObject({ status: "updated" });

    const visits: string[] = [];
    schoolHandler.respond = (request, response) => {
      const origin = request.headers["x-tigerduck-test-school-origin"];
      if (origin === service && request.url === path) {
        if (request.headers.cookie?.includes("selection=returned")) {
          visits.push("landing");
          return returned(request, response);
        }
        visits.push("read");
        return response.writeHead(302, { location: sso + "/silent-return" }).end();
      }
      if (origin === sso && request.url === "/silent-return" && request.headers.cookie?.includes("sso-session=yes")) {
        visits.push("SSO");
        return response.writeHead(302, { location: service + "/service-callback" }).end();
      }
      if (origin === service && request.url === "/service-callback") {
        visits.push("callback");
        return response.writeHead(302, {
          location: path, "Set-Cookie": "selection=returned; Path=/; Secure; HttpOnly",
        }).end();
      }
      if (origin === sso && request.method === "POST") visits.push("credential POST");
      return school(request, response);
    };

    const result = await page.evaluate((kind) => kind === "roster" ? window.tigerDuck.refreshTimetable()
      : window.tigerDuck.historicalTimetable("1222"), name);
    expect(result).toMatchObject({ status: "updated", snapshot: { data: { courses: [expect.objectContaining({ courseNo })] } } });
    expect(visits).toEqual(["read", "SSO", "callback", "landing"]);
  });
}

persistedSessionTest("historical timetable recovers once from a score and SSO redirect loop", async ({ page, schoolHandler }) => {
  const { respond, requests } = fakeScoreSession({ bounce: "loop" });
  schoolHandler.respond = respond;
  await openHistoricalSemester(page);
  await expect(page.getByRole("button", { name: /Algorithms/ })).toContainText("IB-201");
  expect(requests.filter(([name]) => name === "submit login")).toHaveLength(1);
  expect(requests.filter(([name]) => name === "score login")[0]).toEqual(["score login", ""]);
});

persistedSessionTest("historical timetable clears expired score cookies before signing in again", async ({
  page, schoolHandler,
}) => {
  const { respond, requests, rosterCookies } = fakeScoreSession();
  schoolHandler.respond = respond;
  await openHistoricalSemester(page);
  await expect(page.getByRole("button", { name: /Algorithms/ })).toContainText("IB-201");
  expect(requests).toEqual([
    ["transcript", ""], ["score login", ""], ["submit login", ""], ["score login", ""], ["transcript", "score=fresh"],
  ]);
  rosterCookies.length = 0;
  expect(await page.evaluate(async () => (await window.tigerDuck.refreshTimetable()).status)).toBe("updated");
  expect(rosterCookies).toEqual(["selection=yes"]);
});

persistedSessionTest("historical timetable clears score-issued shared-domain cookies and keeps selection cookies", async ({
  page, schoolHandler,
}) => {
  const { respond, requests, rosterCookies } = fakeScoreSession({ sharedCookies: true });
  schoolHandler.respond = respond;
  await openHistoricalSemester(page);
  await expect.poll(() => requests.filter(([name]) => name === "score login")[0]?.[1])
    .toBe("selection-shared=keep");
  await expect(page.getByRole("button", { name: /Algorithms/ })).toContainText("IB-201");
  expect(requests.filter(([name]) => name === "transcript").map(([, cookies]) => cookies)).toEqual([
    "selection-shared=keep", "selection-shared=keep; score=fresh",
  ]);
  rosterCookies.length = 0;
  expect(await page.evaluate(async () => (await window.tigerDuck.refreshTimetable()).status)).toBe("updated");
  expect(rosterCookies).toEqual(["selection=yes"]);
});

persistedSessionTest("historical timetable retries once when redirected to another NTUST host", async ({
  page, schoolHandler,
}) => {
  const { respond, requests } = fakeScoreSession({ bounce: "other-host", expiresAgain: true });
  schoolHandler.respond = respond;
  await openHistoricalSemester(page);
  const prompt = page.getByRole("alert").filter({ hasText: "Session expired" });
  await expect(prompt.getByRole("button", { name: "Sign in again" })).toBeVisible();
  // Like Mac, the score read follows a redirect to any https host under ntust.edu.tw before signing in again.
  expect(requests).toEqual([
    ["transcript", ""], ["unlisted host", ""], ["score login", ""], ["submit login", ""], ["score login", ""],
    ["transcript", "score=fresh"],
  ]);
});

for (const expiresAgain of [false, true]) {
  persistedSessionTest(`historical timetable handles a same-origin score redirect (${expiresAgain ? "prompts" : "recovers"})`, async ({
    page, schoolHandler,
  }) => {
    const { respond, requests } = fakeScoreSession({ bounce: "same-origin", expiresAgain });
    schoolHandler.respond = respond;
    await openHistoricalSemester(page);
    await expect.poll(() => requests.filter(([name]) => name === "transcript").length).toBe(2);
    if (expiresAgain) {
      const prompt = page.getByRole("alert").filter({ hasText: "Session expired" });
      await expect(prompt.getByRole("button", { name: "Sign in again" })).toBeVisible();
    } else {
      await expect(page.getByRole("button", { name: /Algorithms/ })).toContainText("IB-201");
    }
    expect(requests.map(([name]) => name)).toEqual([
      "transcript", "score landing", "score login", "submit login", "score login", "transcript",
      ...(expiresAgain ? ["score landing"] : []),
    ]);
  });
}

persistedSessionTest("sign-out prevents a pending score login from submitting credentials", async ({ page, schoolHandler }) => {
  const { respond } = fakeScoreSession({ bounce: "inline" });
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let submissions = 0;
  schoolHandler.respond = async (request, response) => {
    if (request.url === "/account/login?service=score") {
      if (request.method === "GET") {
        started.resolve();
        await release.promise;
      } else if (request.method === "POST") {
        submissions += 1;
      }
    }
    return respond(request, response);
  };
  await signIn(page);
  const history = page.evaluate(() => window.tigerDuck.historicalTimetable("1222"));
  try {
    await started.promise;
    await page.evaluate(() => window.tigerDuck.signOut());
  } finally {
    release.resolve();
  }
  expect((await history).status).toBe("session-expired");
  expect(submissions).toBe(0);
});

test("queued historical timetable reads stop at sign-out", async ({ page, schoolHandler }) => {
  const school = fakeTimetable("Current", { historical: true });
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let transcriptRequests = 0;
  schoolHandler.respond = async (request, response) => {
    if (request.url === "/StuScoreQueryServ/StuScoreQuery/DisplayAll") {
      transcriptRequests += 1;
      started.resolve();
      await release.promise;
    }
    return school(request, response);
  };
  await signIn(page);
  const first = page.evaluate(() => window.tigerDuck.historicalTimetable("1222"));
  await started.promise;
  const queued = page.evaluate(async () => {
    const history = window.tigerDuck.historicalTimetable("1212");
    await window.tigerDuck.signOut();
    return history;
  });
  try {
    await expect.poll(() => page.evaluate(() => window.tigerDuck.getSchoolStudentId())).toBeNull();
  } finally {
    release.resolve();
    await Promise.all([first, queued]);
  }
  expect(transcriptRequests).toBe(1);
  expect((await queued).status).toBe("session-expired");
});

test("historical timetable asks for sign-in when the score login page returns and no password was saved", async ({
  backendOrigin, schoolHandler, schoolOrigin, systemLanguages,
}, testInfo) => {
  const { respond, requests } = fakeScoreSession({ bounce: "inline" });
  schoolHandler.respond = respond;
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await openHistoricalSemester(page);
    const prompt = page.getByRole("alert").filter({ hasText: "Session expired" });
    await expect(prompt.getByRole("button", { name: "Sign in again" })).toBeVisible();
    expect(requests).toEqual([["transcript", ""]]);
  }, testInfo, {
    systemLanguages,
    testEndpoints: { school: schoolOrigin, backend: backendOrigin },
    testKeystore: "unavailable",
  });
});

test("General switches English course abbreviations on the open timetable", async ({ page, desktop, schoolHandler }) => {
  schoolHandler.respond = fakeTimetable(".NET Programming", { extraCourses: [
    { courseNo: "CS3456789", courseName: "Special Topics 2040", node: "T1", room: "IB-102" },
  ] });
  await signIn(page);
  const table = page.getByRole("table", { name: "Class table" });
  const settings = await openSettings(desktop, page, "general");
  const toggle = settings.getByRole("switch", { name: "Use English course abbreviations" });
  await expect(toggle).toBeChecked();
  await toggle.uncheck();
  await expect(table.getByText(".NET Programming", { exact: true }).first()).toBeVisible();
  await toggle.check();
  await expect(table.getByText(".NET Prog", { exact: true }).first()).toBeVisible();
  await expect(table.getByText("Special Topics 2040", { exact: true })).toBeVisible();
});

test("English classroom abbreviations update the timetable and survive restart", async ({
  backendOrigin, schoolOrigin, schoolHandler, systemLanguages,
}, testInfo) => {
  const full = "Gongguan International Conference Room";
  const short = "Gongguan Intl Conf Rm";
  schoolHandler.respond = fakeTimetable("Geometry", { extraCourses: [
    { courseNo: "CS3456789", courseName: "Logic", node: "T1", room: full },
    { courseNo: "CS4456789", courseName: "Studio", node: "W1", room: "Studio Z" },
  ] });
  const options = { systemLanguages, testEndpoints: { school: schoolOrigin, backend: backendOrigin },
    testKeystore: "available" as const };
  const room = (page: Page, name: string) => page.getByRole("table").getByText(name, { exact: true });
  const toggle = (page: Page) => page.getByRole("switch", { name: "Use English classroom abbreviations" });
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await signIn(page);
    await expect(room(page, short)).toBeVisible();
    await expect(room(page, "Studio Z")).toBeVisible();
    const settings = await openSettings(desktop, page, "general");
    await expect(toggle(settings)).toBeChecked();
    await toggle(settings).uncheck();
    await expect(room(page, full)).toBeVisible();
  }, testInfo, options);
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await openClassTable(page);
    await expect(room(page, full)).toBeVisible();
    const settings = await openSettings(desktop, page, "general");
    await expect(toggle(settings)).not.toBeChecked();
    await toggle(settings).check();
    await expect(room(page, short)).toBeVisible();
  }, testInfo, options);
});

test("Mandarin classroom display follows the local choice across restarts and app languages", async ({
  backendOrigin, schoolOrigin, schoolHandler, systemLanguages,
}, testInfo) => {
  const courses = [
    { courseNo: "CS3456789", courseName: "Logic", node: "T1", room: "115研討室" },
    { courseNo: "CS4456789", courseName: "Studio", node: "W1", room: "Gongguan International Conference Room" },
    { courseNo: "CS5456789", courseName: "History", node: "F1", room: "新教室" },
  ];
  schoolHandler.respond = fakeTimetable("Geometry", { extraCourses: courses });
  const options = { systemLanguages, testEndpoints: { school: schoolOrigin, backend: backendOrigin },
    testKeystore: "available" as const };
  const picker = (page: Page) => page.getByRole("combobox", { name: "When classroom name is in Mandarin" });
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await signIn(page);
    const table = page.getByRole("table");
    await expect(table.getByText("115研討室")).toBeVisible();
    const settings = await openSettings(desktop, page, "general");
    await expect(picker(settings)).toHaveValue("original");
    await picker(settings).selectOption({ label: "Display pinyin" });
    await expect(table.getByText("115 Yan Tao Shi")).toBeVisible();
    await expect(table.getByText("Gongguan Intl Conf Rm")).toBeVisible();
    await expect(table.getByText("新教室")).toBeVisible();
    await picker(settings).selectOption({ label: "Display original" });
    await expect(table.getByText("115研討室")).toBeVisible();
    await picker(settings).selectOption({ label: "Display translated" });
    await expect(table.getByText("115 Seminar Room")).toBeVisible();
  }, testInfo, options);
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await openClassTable(page);
    const table = page.getByRole("table");
    await expect(table.getByText("115 Seminar Room")).toBeVisible();
    const settings = await openSettings(desktop, page, "general");
    await expect(picker(settings)).toHaveValue("translated");
    await settings.getByRole("switch", { name: "Use English classroom abbreviations" }).uncheck();
    await expect(picker(settings)).toHaveCount(0);
    schoolHandler.respond = fakeTimetable("幾何", { extraCourses: courses, language: "zh" });
    await settings.getByRole("combobox", { name: "Language" }).selectOption("zh-Hant");
    await expect(page.locator("html")).toHaveAttribute("lang", "zh-Hant");
    await expect(table.getByText("115 Seminar Room")).toBeVisible();
    await settings.getByRole("switch", { name: "使用英文教室名縮寫" }).check();
    await settings.getByRole("combobox", { name: "當教室名稱為中文時" }).selectOption({ label: "顯示拼音" });
    await expect(table.getByText("115 Yan Tao Shi")).toBeVisible();
  }, testInfo, options);
});

test("a long course name occupies three lines above the room", async ({ page, schoolHandler }) => {
  const name = "Advanced Methods in Computational Science and Engineering ".repeat(5).trim();
  schoolHandler.respond = fakeTimetable(name);
  await signIn(page);
  const tile = page.getByRole("button", { name: /^Advanced Methods/ }).first();
  const title = tile.getByText(name, { exact: true });
  await expect(title).toBeVisible();
  const heightInLines = await title.evaluate(element => {
    const range = document.createRange();
    range.setStart(element.firstChild!, 0);
    range.setEnd(element.firstChild!, 1);
    return element.getBoundingClientRect().height / range.getBoundingClientRect().height;
  });
  expect(Math.round(heightInLines)).toBe(3);
  await expect(tile.getByText("IB-301")).toBeVisible();
});

test("whole course tiles keep their palette fills when a colliding course joins the roster", async ({ page, schoolHandler }) => {
  schoolHandler.respond = fakeTimetable("Geometry");
  await signIn(page);
  const tiles = page.getByRole("button", { name: /^Geometry/ });
  await expect(tiles).toHaveCount(3);
  for (const tile of await tiles.all()) {
    await expect(tile).toHaveCSS("background-color", "rgba(255, 107, 107, 0.4)");
  }
  schoolHandler.respond = fakeTimetable("Geometry", { extraCourses: [
    { courseNo: "CS1234549", courseName: "Logic", node: "W1", room: "IB-102" },
  ] });
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.getByRole("button", { name: /^Logic/ })).toHaveCSS("background-color", "rgba(78, 205, 196, 0.4)");
  await expect(tiles.first()).toHaveCSS("background-color", "rgba(255, 107, 107, 0.4)");
});

for (const [allYear, duration, requireOption, courseType] of [
  ["F", "Full year", "R", "Required"], ["h", "One semester", "e", "Elective"],
]) {
  test(`course details show the school's credits and enrollment for a ${courseType.toLowerCase()} course`, async ({ page, schoolHandler }) => {
    schoolHandler.respond = fakeTimetable("Software Engineering", { allYear, requireOption });
    await signIn(page);
    await page.getByRole("button", { name: /^Software Eng/ }).first().click();
    const panel = page.getByRole("dialog", { name: "Software Eng" });
    for (const text of ["Dimension", "Humanities", "Duration", duration, "Course type", courseType,
      "Credits", "2.5", "Enrollment", "17 / 32"]) {
      await expect(panel.getByText(text, { exact: true })).toBeVisible();
    }
  });
}

test("course detail meeting cards describe the selected block or show missing values", async ({ page, schoolHandler }) => {
  schoolHandler.respond = fakeTimetable("Geometry", { extraCourses: [
    { courseNo: "CS3456789", courseName: "Practicum", node: "", room: "" },
  ] });
  await signIn(page);
  for (const [tile, room, time] of [
    [/^Geometry.*IB-301$/,  "IB-301", "08:10–10:00"],
    [/^Geometry.*TR-202$/,  "TR-202", "09:10–10:00"],
    ["Practicum", "—", "—"],
  ] as const) {
    await page.getByRole("button", { name: tile, exact: true }).first().click();
    const panel = page.getByRole("dialog");
    await expect(panel.getByRole("group", { name: "Location", exact: true })).toContainText(room);
    await expect(panel.getByRole("group", { name: "Time", exact: true })).toContainText(time);
    await page.keyboard.press("Escape");
  }
});

test("course detail rows copy their displayed values and confirm each copy", async ({ page, desktop, schoolHandler }) => {
  schoolHandler.respond = fakeTimetable("Geometry");
  await desktop.evaluate(({ clipboard }) => {
    let copied = "";
    clipboard.writeText = async text => { copied = text; };
    clipboard.readText = async () => copied;
  });
  await signIn(page);
  await page.getByRole("button", { name: /^Geometry/ }).first().click();
  const panel = page.getByRole("dialog", { name: "Geometry" });
  for (const [label, value, hint, confirmation] of [
    ["Instructor", "王明 / Ada Lin", "Copy instructor", "Instructor copied"],
    ["Code", "CS1234567", "Copy code", "Code copied"],
  ]) {
    const row = panel.getByRole("button", { name: `${label} ${value}`, exact: true });
    await expect(row).toHaveAttribute("title", hint);
    await row.click();
    await expect(panel.getByRole("status")).toHaveText(confirmation);
    expect(await desktop.evaluate(({ clipboard }) => clipboard.readText())).toBe(value);
  }
  await expect(panel.getByRole("status")).toBeEmpty();
});

test("clicking a course shows its detail header over the timetable until dismissed", async ({ page, schoolHandler }) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  await signIn(page);

  const course = page.getByRole("button", { name: /^Software Eng/ }).first();
  const color = await course.evaluate((tile) => getComputedStyle(tile).borderInlineStartColor);
  await course.click();
  const panel = page.getByRole("dialog", { name: "Software Eng" });
  const heading = panel.getByRole("heading", { name: "Software Eng" });
  await expect(heading).toBeVisible();
  const stripe = panel.getByRole("separator");
  await expect(stripe).toBeVisible();
  await expect(stripe).toHaveCSS("background-color", color);
  expect(await panel.evaluate((dialog) => getComputedStyle(dialog, "::backdrop").backgroundColor))
    .toBe("rgba(0, 0, 0, 0.35)");
  await heading.click();
  await expect(panel).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await course.click();
  await expect(panel).toBeVisible();
  await page.mouse.click(1, 1);
  await expect(panel).toBeHidden();
  await expect(course).toBeFocused();
});

test("switching to a historical semester shows its courses and restricts editing", async ({ page, desktop, schoolHandler, backendHandler }) => {
  const studentId = "B12201001";
  schoolHandler.respond = fakeTimetable("Software Engineering", { historical: true, studentIds: [studentId], extraCourses: [
    { courseNo: "CS3456789", courseName: "Practicum", node: "", room: "", credits: 1 },
  ] });
  await expect(await signInToSchool(page, { studentId })).toHaveCount(0);
  await openClassTable(page);

  const current = page.getByRole("button", { name: "Software Eng 王明 / Ada Lin IB-301", exact: true }).first();
  await expect(current).toBeVisible();
  const header = page.getByRole("main").locator("header");
  await expect(header.getByText("123-2 · 2 courses · 3.5 credits", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Semester 1232" }).click();
  await expect(page.getByRole("menuitem", { name: "1222", exact: true })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "1212", exact: true })).toHaveCount(0);
  await page.getByRole("menuitem", { name: "1222", exact: true }).click();
  const historical = page.getByRole("button", { name: /Algorithms/ });
  await expect(historical).toContainText("IB-201");
  await expect(header.getByText("122-2 · 1 courses · 0 credits", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add course", exact: true })).toBeVisible();
  await expect(current).toHaveCount(0);
  await desktop.evaluate(({ clipboard }) => {
    let copied = "";
    clipboard.writeText = async text => { copied = text; };
    clipboard.readText = async () => copied;
  });
  await page.getByRole("button", { name: "Share class table" }).click();
  const share = page.getByRole("dialog", { name: "Share class table" });
  await share.getByRole("button", { name: "Copy link" }).click();
  await expect(share.getByRole("status")).toHaveText("Link copied");
  expect(decodeTimetableShare(await desktop.evaluate(({ clipboard }) => clipboard.readText()))).toMatchObject({
    studentId, terms: [{ semester: "1222", courseNos: ["CS7654321"] }],
  });
  await share.getByRole("button", { name: "Done" }).click();
  await historical.click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: /ignor/i })).toHaveCount(0);
  await expect(page.getByRole("menuitem", { name: "Delete", exact: true })).toHaveCount(0);
  await expect(page.getByRole("menuitem", { name: "Rename" })).toHaveCount(0);
  await page.getByRole("menuitem", { name: "Edit color" }).click();
  const editor = page.getByRole("dialog", { name: "Edit color" });
  await expect(editor.getByRole("textbox", { name: "Course name" })).toHaveCount(0);
  await editor.locator('input[type="color"]').fill("#ba4321");
  await editor.getByRole("button", { name: "Close", exact: true }).click();
  await expect(historical).toHaveCSS("border-inline-start-color", "rgb(186, 67, 33)");
  await page.getByRole("button", { name: "Semester 1222" }).click();
  await page.getByRole("menuitem", { name: "1232", exact: true }).click();
  await expect(current).toBeVisible();
  await expect(historical).toHaveCount(0);
  await openCourseEditor(current);
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  backendHandler.respond = withFakeTigerDuckLogin((request, response) => {
    if (!request.url?.startsWith("/v4/course-catalog/1222?")) return response.writeHead(404).end();
    response.writeHead(200).end(JSON.stringify({ courses: [
      { Semester: "1222", CourseNo: "CS5550001", CourseName: "Robotics", Node: "R1" },
    ] }));
  });
  async function pick(from: string, to: string) {
    await page.getByRole("button", { name: "Semester " + from }).click();
    await page.getByRole("menuitem", { name: to, exact: true }).click();
  }
  await pick("1232", "1222");
  await page.getByRole("button", { name: "Add course", exact: true }).click();
  await page.getByRole("searchbox").fill("Robotics");
  await page.getByRole("button", { name: /Robotics/ }).click();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  const manual = page.getByRole("table").getByRole("button", { name: /Robotics/ });
  await expect(manual).toBeVisible();
  await pick("1222", "1232");
  await expect(current).toBeVisible();
  await expect(manual).toHaveCount(0);
  await pick("1232", "1222");
  await expect(manual).toBeVisible();
});

persistedSessionTest("share All after offline relaunch includes every viewed historical course and manual addition", async ({
  page, desktop, desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  const studentId = "B12201001";
  schoolHandler.respond = fakeTimetable("Current", { historical: true, secondHistoricalCourse: true, studentIds: [studentId] });
  backendHandler.respond = withFakeTigerDuckLogin((request, response) => {
    if (!request.url?.startsWith("/v4/course-catalog/1222?")) return response.writeHead(404).end();
    response.end(JSON.stringify({ courses: [
      { Semester: "1222", CourseNo: "CS5550001", CourseName: "Robotics", Node: "R1" },
    ] }));
  });
  await expect(await signInToSchool(page, { studentId })).toHaveCount(0);
  await openClassTable(page);
  await expect(page.getByRole("table").getByRole("button", { name: /Current/ }).first()).toBeVisible();
  await page.evaluate(async () => {
    await window.tigerDuck.setTigerSyncPreferences({ sync_courses: false });
    await window.tigerDuck.historicalTimetable("1222");
    await window.tigerDuck.getCourseCatalog("1222");
    await window.tigerDuck.setCatalogCourseAdded("1222", "CS5550001", true);
  });
  await desktop.close();
  schoolHandler.respond = request => request.destroy();
  await withDesktop(async app => {
    const next = await app.firstWindow();
    await openClassTable(next);
    await app.evaluate(({ clipboard }) => {
      let copied = "";
      clipboard.writeText = async text => { copied = text; };
      clipboard.readText = async () => copied;
    });
    await next.getByRole("button", { name: "Share class table" }).click();
    const share = next.getByRole("dialog", { name: "Share class table" });
    await share.getByRole("combobox").selectOption("all");
    await share.getByRole("button", { name: "Copy link" }).click();
    await expect(share.getByRole("status")).toHaveText("Link copied");
    const decoded = decodeTimetableShare(await app.evaluate(({ clipboard }) => clipboard.readText()));
    expect(decoded.terms).toEqual([
      { semester, courseNos: [courseNo] },
      { semester: "1222", courseNos: ["CS5550001", "CS7654321", "CS7654322"] },
    ]);
  }, testInfo, desktopOptions);
});

test("a slow current catalog leaves a newer historical catalog usable", async ({ page, schoolHandler, backendHandler }) => {
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  schoolHandler.respond = fakeTimetable("Current", { historical: true });
  backendHandler.respond = withFakeTigerDuckLogin(async (request, response) => {
    if (!request.url?.startsWith("/v4/course-catalog/")) return response.writeHead(404).end();
    const term = request.url.split("/").at(-1)!.split("?")[0];
    if (term === semester) {
      started.resolve();
      await finish.promise;
    }
    response.end(JSON.stringify({ courses: [
      { Semester: term, CourseNo: "CS5550001", CourseName: "Robotics " + term, Node: "R1" },
    ] }));
  });
  await signIn(page);
  await expect(page.getByRole("table").getByRole("button", { name: /Current/ }).first()).toBeVisible();
  const slow = page.evaluate(term => window.tigerDuck.getCourseCatalog(term), semester);
  try {
    await started.promise;
    await page.evaluate(async () => {
      await window.tigerDuck.historicalTimetable("1222");
      await window.tigerDuck.getCourseCatalog("1222");
    });
  } finally {
    finish.resolve();
    await slow;
  }
  const restored = await page.evaluate(() => window.tigerDuck.setCatalogCourseAdded("1222", "CS5550001", true));
  expect(restored).toMatchObject({ data: { courses: expect.arrayContaining([expect.objectContaining({ schoolName: "Robotics 1222" })]) } });
});

test("restoring a hidden school course checks its school meetings for triple bookings", async ({ page, schoolHandler, backendHandler }) => {
  schoolHandler.respond = fakeTimetable("Physics", { overlap: true });
  backendHandler.respond = withFakeTigerDuckLogin((request, response) => {
    if (!request.url?.startsWith("/v4/course-catalog/")) return response.writeHead(404).end();
    response.end(JSON.stringify({ courses: [
      { Semester: semester, CourseNo: courseNo, CourseName: "Physics catalog", Node: "M3" },
      { Semester: semester, CourseNo: "CS5550001", CourseName: "Lab", Node: "M2" },
    ] }));
  });
  await signIn(page);
  await expect(page.getByRole("table").getByRole("button", { name: /Physics/ }).first()).toBeVisible();
  const result = await page.evaluate(async ({ semester, courseNo }) => {
    const api = window.tigerDuck;
    await api.setTigerSyncPreferences({ sync_courses: false });
    await api.getCourseCatalog(semester);
    await api.deleteCourse(semester, courseNo);
    await api.setCatalogCourseAdded(semester, "CS5550001", true);
    return api.setCatalogCourseAdded(semester, courseNo, true);
  }, { semester, courseNo });
  expect(result).toMatchObject({ period: "2", existing: expect.arrayContaining(["Networks", "Lab"]) });
});

test("the selected semester's school roster appears in the weekly timetable", async ({ page, schoolHandler }) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  await signIn(page);

  const table = page.getByRole("table", { name: "Class table" });
  await expect(table.getByRole("columnheader")).toHaveText(["Time", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
  const morning = table.getByRole("row").filter({ hasText: "08:10" });
  await expect(morning.getByRole("button", { name: /^Software Eng/ }).getByText("王明 / Ada Lin", { exact: true })).toBeVisible();
  await expect(morning.getByRole("cell").first()).toContainText("IB-301");
  const nextPeriod = table.getByRole("row").filter({ hasText: "09:10" });
  await expect(nextPeriod.getByRole("cell").nth(4)).toContainText("TR-202");
  await expect(nextPeriod.getByRole("cell").nth(5)).toContainText("TR-202");
  await expect(table.getByText("Other semester")).toHaveCount(0);
});

test("overlapping courses stay side by side and can each be selected", async ({ page, schoolHandler }) => {
  schoolHandler.respond = fakeTimetable("Software Engineering", { overlap: true, extraCourses: [
    { courseNo: "CS3456789", courseName: "Security", node: "M1, M2", room: "TR-101" },
  ] });
  await signIn(page);

  const table = page.getByRole("table", { name: "Class table" });
  const boxes = [];
  for (const name of ["Software Eng", "Security", "Networks"]) {
    const button = table.getByRole("button", { name: new RegExp(name) }).first();
    await button.click();
    await expect(page.getByRole("dialog")).toContainText(name);
    await page.keyboard.press("Escape");
    boxes.push((await button.boundingBox())!);
  }
  const [software, security, networks] = boxes;
  expect(software.y).toBe(security.y);
  expect(networks.y).toBeGreaterThan(software.y);
  expect(networks.y).toBeLessThan(software.y + software.height);
  expect(networks.y).toBeLessThan(security.y + security.height);
  boxes.sort((a, b) => a.x - b.x);
  for (let i = 1; i < boxes.length; i++) {
    expect(boxes[i].x).toBeGreaterThanOrEqual(boxes[i - 1].x + boxes[i - 1].width);
  }
});

for (const { name, node, weekendHeaders } of [
  { name: "weekday classes only", node: "F3", weekendHeaders: [] },
  { name: "Saturday classes only on the weekend", node: "X3", weekendHeaders: ["Sat"] },
  { name: "Sunday classes only on the weekend", node: "U3", weekendHeaders: ["Sun"] },
]) {
  test(`the timetable shows the scheduled columns for ${name}`, async ({ page, schoolHandler }) => {
    schoolHandler.respond = fakeTimetable("Software Engineering", { secondRoomNode: node });
    await signIn(page);

    const table = page.getByRole("table", { name: "Class table" });
    await expect(table.getByRole("columnheader")).toHaveText([
      "Time", "Mon", "Tue", "Wed", "Thu", "Fri", ...weekendHeaders,
    ]);
    const cells = table.getByRole("row").filter({ hasText: "10:20" }).getByRole("cell");
    await expect(cells).toHaveCount(5 + weekendHeaders.length);
    await expect(cells.last()).toContainText("TR-202");
  });
}

for (const { name, node, periods } of [
  { name: "daytime classes", node: "F3", periods: ["1", "2", "3", "4", "6", "7", "8", "9", "10"] },
  { name: "lunch and evening classes", node: "F5, TC", periods: ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "C"] },
]) {
  test(`the timetable shows default and occupied periods for ${name}`, async ({ page, schoolHandler }) => {
    schoolHandler.respond = fakeTimetable("Software Engineering", { secondRoomNode: node, extraCourses: [
      { courseNo: "CS3456789", courseName: "Internship", node: "", room: "" },
    ] });
    await signIn(page);

    const table = page.getByRole("table", { name: "Class table" });
    await expect(table.getByRole("rowheader").locator("span")).toHaveText(periods);
    await expect(page.getByRole("listitem").getByRole("button", { name: "Internship" })).toBeVisible();
  });
}

test("Timetable borders, classrooms and periods update independently and survive restart", async ({
  backendOrigin, schoolOrigin, schoolHandler, systemLanguages,
}, testInfo) => {
  schoolHandler.respond = fakeTimetable("Geometry", { secondRoomNode: "TC", requireOption: "r", extraCourses: [
    { courseNo: "CS3456789", courseName: "Logic", node: "T2", room: "IB-101", requireOption: "E" },
  ] });
  const options = {
    systemLanguages,
    testEndpoints: { backend: backendOrigin, school: schoolOrigin },
    testKeystore: "available" as const,
  };
  const labels = (page: Page) => page.getByRole("table", { name: "Class table" }).getByRole("rowheader").locator("span");
  const toggle = (settings: Page) => settings.getByRole("region", { name: "Class table", exact: true })
    .getByRole("switch", { name: "Show all periods" });
  const rooms = (page: Page) => page.getByRole("table", { name: "Class table" }).getByText("IB-301", { exact: true });
  const showRooms = (settings: Page) => settings.getByRole("switch", { name: "Show classrooms", exact: true });
  const outline = (settings: Page) => settings.getByRole("switch", { name: "Outline required courses" });
  let normalWidth: number;
  async function expectBorders(page: Page, outlined: boolean) {
    const table = page.getByRole("table", { name: "Class table" });
    const width = (name: RegExp) => table.getByRole("button", { name }).first()
      .evaluate(tile => parseFloat(getComputedStyle(tile).borderTopWidth));
    normalWidth ??= await width(/^Logic/);
    expect(await width(/^Logic/)).toBe(normalWidth);
    const required = expect.poll(() => width(/^Geometry/));
    if (outlined) await required.toBeGreaterThan(normalWidth);
    else await required.toBe(normalWidth);
  }
  const all = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "A", "B", "C", "D"];
  const compact = ["1", "2", "3", "4", "6", "7", "8", "9", "10", "C"];

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await signIn(page);
    await expect(labels(page)).toHaveText(compact);
    const settings = await openSettings(desktop, page, "general");
    await expect(rooms(page).first()).toBeVisible();
    await expectBorders(page, false);
    await expect(outline(settings)).not.toBeChecked();
    await outline(settings).check();
    await expectBorders(page, true);
    await expect(showRooms(settings)).toBeChecked();
    await showRooms(settings).uncheck();
    await expect(rooms(page)).toHaveCount(0);
    await expect(toggle(settings)).not.toBeChecked();
    await toggle(settings).check();
    await expect(labels(page)).toHaveText(all);
  }, testInfo, options);

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await openClassTable(page);
    await expect(labels(page)).toHaveText(all);
    const settings = await openSettings(desktop, page, "general");
    await expectBorders(page, true);
    await expect(outline(settings)).toBeChecked();
    await outline(settings).uncheck();
    await expectBorders(page, false);
    await expect(toggle(settings)).toBeChecked();
    await expect(showRooms(settings)).not.toBeChecked();
    await expect(rooms(page)).toHaveCount(0);
    await showRooms(settings).check();
    await expect(rooms(page).first()).toBeVisible();
    await expect(labels(page)).toHaveText(all);
    await toggle(settings).uncheck();
    await expect(labels(page)).toHaveText(compact);
  }, testInfo, options);
});

test("consecutive periods share a course tile and a free period separates tiles", async ({ page, schoolHandler }) => {
  schoolHandler.respond = fakeTimetable("Software Engineering", { extraCourses: [
    { courseNo: "CS3456789", courseName: "Graphics", node: "W2, W1, W4, W6", room: "TR-101" },
  ] });
  await signIn(page);

  const table = page.getByRole("table", { name: "Class table" });
  const tiles = table.getByRole("button", { name: /Graphics/ });
  await expect(tiles).toHaveCount(3);
  const secondPeriod = await table.getByRole("rowheader").filter({ hasText: "09:10" }).boundingBox();
  const thirdPeriod = await table.getByRole("rowheader").filter({ hasText: "10:20" }).boundingBox();
  const firstTile = await tiles.first().boundingBox();
  const fourthPeriodTile = await tiles.nth(1).boundingBox();
  expect(firstTile!.y).toBeLessThan(secondPeriod!.y);
  expect(firstTile!.y + firstTile!.height).toBeGreaterThan(secondPeriod!.y + secondPeriod!.height / 2);
  expect(firstTile!.y + firstTile!.height).toBeLessThanOrEqual(thirdPeriod!.y);
  expect(fourthPeriodTile!.y).toBeGreaterThanOrEqual(thirdPeriod!.y + thirdPeriod!.height);
});

test("refreshing the timetable after course selection expires signs in again and updates the roster", async ({
  backendOrigin, schoolHandler, schoolOrigin, systemLanguages,
}, testInfo) => {
  let school = fakeTimetable("Software Engineering");
  let moodlePosts = 0;
  schoolHandler.respond = (request, response) => {
    if (request.method === "POST" && request.url === "/account/login?service=moodle") moodlePosts += 1;
    return school(request, response);
  };
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await signIn(page);
    const table = page.getByRole("table", { name: "Class table" });
    await expect(table.getByText("Software Eng").first()).toBeVisible();

    expect(moodlePosts).toBe(1);
    school = fakeTimetable("Distributed Systems", { selectionCookie: "selection=renewed" });
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await expect(table.getByText("Distributed Systems").first()).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(await loginScreen(page)).toHaveCount(0);
    expect(moodlePosts).toBe(1);
  }, testInfo, {
    systemLanguages,
    testEndpoints: { school: schoolOrigin, backend: backendOrigin },
    testKeystore: "available",
  });
});

test("the current timetable keeps its roster and source status while a saved password is refused", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  const endPasswordWait = passwordWaitEnder(backendHandler);
  const saved = fakeTimetable("Software Engineering");
  const recovered = fakeTimetable("Distributed Systems", { selectionCookie: "selection=renewed" });
  const refusing = fakeSchoolLogin({ studentIds: [] });
  let roster = saved;
  let refuses = false;
  let passwordPosts = 0;
  let rosterReads = 0;
  schoolHandler.respond = (request, response) => {
    if (request.url === "/ChooseList/D01/D01") rosterReads += 1;
    if (request.method === "POST" && request.url?.startsWith("/account/login?service=courses")) {
      passwordPosts += 1;
      if (refuses) return refusing(request, response);
    }
    return roster(request, response);
  };

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await signIn(page);
    const table = page.getByRole("table", { name: "Class table" });
    const cachedCourse = table.getByText("Software Eng").first();
    const refresh = page.getByRole("button", { name: "Refresh", exact: true });
    const details = page.getByRole("group", { name: "Sync status" });
    const selection = details.getByRole("term").filter({ hasText: "Course selection" })
      .locator("..").getByRole("definition");
    const checkStatus = async () => {
      await page.getByRole("button", { name: "Sync status" }).click();
      await expect(selection).toHaveText("OK");
      await page.keyboard.press("Escape");
    };

    await expect(cachedCourse).toBeVisible();
    await checkStatus();
    const initialPosts = passwordPosts;
    roster = recovered;
    refuses = true;
    await refresh.click();
    await expect.poll(() => passwordPosts).toBe(initialPosts + 1);
    await expect(refresh).toBeEnabled();
    await expect(cachedCourse).toBeVisible();
    await expect(page.getByRole("button", { name: "Sign in again", exact: true })).toHaveCount(0);
    await checkStatus();

    await advanceMainClock(desktop, 9_999);
    const beforeRefresh = rosterReads;
    await refresh.click();
    await expect.poll(() => rosterReads).toBeGreaterThan(beforeRefresh);
    await expect(refresh).toBeEnabled();
    await expect(cachedCourse).toBeVisible();
    await checkStatus();
    expect(passwordPosts).toBe(initialPosts + 1);

    refuses = false;
    await endPasswordWait(desktop, page);
    expect(passwordPosts).toBe(initialPosts + 2);
    await refresh.click();
    await expect(table.getByText("Distributed Systems").first()).toBeVisible();
    await checkStatus();
    expect(passwordPosts).toBe(initialPosts + 2);
  }, testInfo, { ...desktopOptions, testKeystore: "available", mainClockStartsAt: Date.UTC(2026, 11, 13) });
});

test("an expired timetable prompts for the school password again when the keystore is unavailable", async ({
  backendOrigin, schoolHandler, schoolOrigin, systemLanguages,
}, testInfo) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await signIn(page);
    const table = page.getByRole("table", { name: "Class table" });
    const cachedCourse = table.getByText("Software Eng").first();
    await expect(cachedCourse).toBeVisible();

    schoolHandler.respond = fakeTimetable("Software Engineering", { selectionCookie: "selection=renewed" });
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    const prompt = page.getByRole("alert").filter({ hasText: "Session expired" });
    await expect(prompt).toBeVisible();
    await expect(cachedCourse).toBeVisible();
    await prompt.getByRole("button", { name: "Sign in again", exact: true }).click();

    const login = await loginScreen(page);
    await expect(login.getByLabel("Student ID", { exact: true })).toHaveValue(fakeStudentId);
    const password = login.getByLabel("Password", { exact: true });
    await expect(password).toBeFocused();
    await expect(password).toHaveValue("");
    schoolHandler.respond = fakeTimetable("Distributed Systems", { selectionCookie: "selection=renewed" });
    await password.fill(fakePassword);
    await login.getByRole("button", { name: "Sign in", exact: true }).click();

    await expect(table.getByText("Distributed Systems").first()).toBeVisible();
    await expect(prompt).toHaveCount(0);
    await expect(stat(desktopProfilePath(testInfo, "school-credentials.json")))
      .rejects.toMatchObject({ code: "ENOENT" });
  }, testInfo, {
    systemLanguages,
    testEndpoints: { school: schoolOrigin, backend: backendOrigin },
    testKeystore: "unavailable",
  });
});

test("the saved timetable stays visible during an offline refresh and can be refreshed after reconnecting", async ({
  page, schoolHandler,
}) => {
  test.slow(); // Over 10 seconds of real time even on an idle computer.
  schoolHandler.respond = fakeTimetable("Software Engineering");
  await signIn(page);
  const table = page.getByRole("table", { name: "Class table" });
  await expect(table.getByText("Software Eng").first()).toBeVisible();
  const status = page.getByRole("button", { name: "Sync status" });
  const refresh = page.getByRole("button", { name: "Refresh", exact: true });
  const offline = page.getByText(offlineMessage, { exact: true });
  await expect(refresh).toBeEnabled();

  let failRosterRequest: (() => void) | undefined;
  const live = schoolHandler.respond;
  schoolHandler.respond = (request, response) => {
    if (request.url === "/ChooseList/D01/D01") {
      if (failRosterRequest) return void request.destroy();
      failRosterRequest = () => request.destroy();
      return;
    }
    return live(request, response);
  };
  await page.getByRole("button", { name: "Announcements", exact: true }).click();
  await page.getByRole("button", { name: "Class table", exact: true }).click();
  try {
    await expect.poll(() => Boolean(failRosterRequest)).toBe(true);
    await expect(table.getByText("Software Eng").first()).toBeVisible();
    await expect(refresh).toBeDisabled();
    await expect(page.getByRole("status", { name: "Sync status" })).toHaveAccessibleDescription("Syncing…");
  } finally {
    failRosterRequest?.();
  }
  await expect(status).toHaveAccessibleDescription("Failed", { timeout: 12_000 });
  await status.click();
  await expect(offline).toBeVisible();
  await expect(table.getByText("Software Eng").first()).toBeVisible();
  await page.keyboard.press("Escape");

  schoolHandler.respond = fakeTimetable("Distributed Systems", { closed: true });
  await refresh.click();
  await expect(table.getByText("Distributed Systems").first()).toBeVisible();
  await status.click();
  await expect(page.getByText("Last updated", { exact: true })).toBeVisible();
  await expect(offline).toHaveCount(0);
});

test("without an open or remembered selection term, the latest started academic term supplies the roster term", async ({
  page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Distributed Systems", { term: "113H", closed: true });
  backendHandler.respond = withFakeTigerDuckLogin((request, response) => {
    if (request.url !== "/v4/calendar/semesters") return response.writeHead(404).end();
    return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
      semesters: [
        { code: "1751", start: "2086-09-01", end: "2087-01-18" },
        { code: "113H", start: "2025-07-01", end: "2025-08-19" },
        { code: "1132", start: "2025-02-17", end: "2025-06-20" },
      ],
      holidays: [],
    }));
  });
  await signIn(page);
  await expect(page.getByText("Semester 113H", { exact: true })).toBeVisible();
  await expect(page.getByRole("table", { name: "Class table" }).getByText("Distributed Systems").first()).toBeVisible();
});

test("a fresh app process restores the saved roster for the signed-in student when selection is offline", async ({
  backendOrigin, schoolOrigin, schoolHandler,
}, testInfo) => {
  test.slow(); // Over 10 seconds of real time even on an idle computer.
  const options = {
    systemLanguages: ["en-US"],
    testEndpoints: { backend: backendOrigin, school: schoolOrigin },
    testKeystore: "available" as const,
  };
  const live = fakeTimetable("Software Engineering");
  schoolHandler.respond = live;
  const getCourse = (page: Page) => page.getByRole("table", { name: "Class table" })
    .getByText("Software Eng").first();

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await signIn(page);
    await expect(getCourse(page)).toBeVisible();
  }, testInfo, options);

  schoolHandler.respond = (request, response) => {
    if (request.url === "/ChooseList/D01/D01") return request.destroy();
    return live(request, response);
  };
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await openClassTable(page);
    await expectOffline(page);
    await expect(getCourse(page)).toBeVisible();
  }, testInfo, options);
});

for (const failure of ["invalid response", "disconnect", "timeout"] as const) {
  test(`a startup sign-in ${failure} keeps the saved timetable and allows immediate recovery`, async ({
    desktopOptions, schoolHandler,
  }, testInfo) => {
    if (failure === "timeout") test.slow(); // Waits for a real request deadline.
    const options = { ...desktopOptions, testKeystore: "available" as const };
    const table = (page: Page) => page.getByRole("table", { name: "Class table" });
    schoolHandler.respond = fakeTimetable("Software Engineering");
    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      await signIn(page);
      await expect(table(page).getByText("Software Eng").first()).toBeVisible();
    }, testInfo, options);

    const recovered = fakeTimetable("Distributed Systems");
    let available = false;
    let recoveredPosts = 0;
    let failedPosts = 0;
    const timeoutRequestClosed = Promise.withResolvers<void>();
    schoolHandler.respond = (request, response) => {
      if (request.method === "POST" && request.url === "/account/login?service=courses") {
        if (!available) {
          failedPosts += 1;
          request.resume();
          if (failure === "invalid response") return response.end("<h1>Unexpected school response</h1>");
          if (failure === "timeout" && failedPosts === 1) {
            // Hold the startup response until the app's actual request deadline aborts it.
            response.once("close", timeoutRequestClosed.resolve);
            return;
          }
          return response.destroy();
        }
        recoveredPosts += 1;
      }
      return recovered(request, response);
    };

    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      await expect.poll(() => failedPosts).toBeGreaterThan(0);
      if (failure === "timeout") await timeoutRequestClosed.promise;
      await expect(await loginScreen(page)).toHaveCount(0);
      await openClassTable(page);
      await expect(table(page).getByText("Software Eng").first()).toBeVisible();
      const refresh = page.getByRole("button", { name: "Refresh", exact: true });
      await expect(refresh).toBeEnabled();
      if (failure !== "invalid response") await expectOffline(page);

      // The clock has not advanced through the first refusal wait. A recovery post must get through.
      available = true;
      await refresh.click();
      await expect(table(page).getByText("Distributed Systems").first()).toBeVisible();
      expect(recoveredPosts).toBe(1);

      await signOutInSettings(desktop, page);
      await expect(await loginScreen(page)).toBeVisible();
      await expect(table(page).getByText("Distributed Systems")).toHaveCount(0);
    }, testInfo, { ...options, mainClockStartsAt: Date.parse("2027-03-01T09:00:00+08:00") });

    await withDesktop(async (desktop) => {
      await expect(await loginScreen(await desktop.firstWindow())).toBeVisible();
      expect(recoveredPosts).toBe(1);
    }, testInfo, options);
  });
}

test("signing out clears the timetable", async ({ desktop, page, schoolHandler }) => {
  test.slow(); // Over 10 seconds of real time even on an idle computer.
  const live = fakeTimetable("Software Engineering", { historical: true });
  schoolHandler.respond = live;
  await signIn(page);
  await expect(page.getByText("Software Eng").first()).toBeVisible();

  const history = await page.evaluate(() => window.tigerDuck.historicalTimetable("1222"));
  expect(history.status).toBe("updated");
  await signOutInSettings(desktop, page);
  schoolHandler.respond = (request, response) => {
    if (request.url === "/ChooseList/D01/D01") return request.destroy();
    return live(request, response);
  };

  await signIn(page);
  await expectOffline(page);
  expect(await page.evaluate(() => window.tigerDuck.timetableShareTerms())).toEqual([]);
  await expect(page.getByRole("table", { name: "Class table" })).toHaveCount(0);
});

test("the teaching term roster and manual additions get changes while another semester is open", async ({
  page, schoolHandler, backendHandler,
}) => {
  const studentId = "B12201001";
  schoolHandler.respond = fakeTimetable("Next semester", { historical: true, studentIds: [studentId] });
  const queries: unknown[] = [];
  backendHandler.respond = withFakeTigerDuckLogin(async (request, response) => {
    if (request.url === "/v4/calendar/semesters") {
      return response.end(JSON.stringify({ semesters: [{ code: "1222", start: "2026-02-01" }] }));
    }
    if (request.url?.startsWith("/v4/course-catalog/1222?")) return response.end(JSON.stringify({
      courses: [{ Semester: "1222", CourseNo: "CS5550001", CourseName: "Robotics", Node: "R1" }],
    }));
    if (request.url !== "/v4/calendar/course-changes") return response.writeHead(404).end();
    const body = JSON.parse(await text(request));
    queries.push(body);
    return response.end(JSON.stringify({
      term: body.term, version: "roster", unchanged: false,
      changes: [
        { id: 1, course_no: "CS7654321", kind: "room", room: "IB-711", class_days: ["2026-07-22"] },
        { id: 2, course_no: "CS5550001", kind: "room", room: "IB-712", class_days: ["2026-07-23"] },
      ].filter(change => body.courses.includes(change.course_no)),
    }));
  });
  await page.clock.setFixedTime("2026-07-20T07:00:00+08:00");
  await expect(await signInToSchool(page, { studentId })).toHaveCount(0);
  await openClassTable(page);
  await page.getByRole("button", { name: "Semester 1232" }).click();
  await page.getByRole("menuitem", { name: "1222", exact: true }).click();
  const table = page.getByRole("table", { name: "Class table" });
  await expect(table).toContainText("Algorithms");
  await expect(table).toContainText("IB-711");
  await page.getByRole("button", { name: "Add course", exact: true }).click();
  await page.getByRole("searchbox").fill("Robotics");
  await page.getByRole("button", { name: /Robotics/ }).click();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(table).toContainText("IB-712");
  expect(queries).toContainEqual({
    term: "1222", courses: ["CS5550001", "CS7654321"], kinds: ["assessment", "online"],
  });
});

test("a current imported course gets changes even if the school roster is unavailable", async ({
  page, schoolHandler, backendHandler,
}) => {
  const school = fakeTimetable("Own", {
    importedCourse: (_term, number) => ({
      CourseName: number, Node: number === "CS5140701" ? "W3" : "F4", ClassRoomNo: "IB-405",
    }),
  });
  schoolHandler.respond = (request, response) => request.url === "/ChooseList/D01/D01"
    ? response.writeHead(503).end() : school(request, response);
  const queries: unknown[] = [];
  backendHandler.respond = withFakeTigerDuckLogin(async (request, response) => {
    if (request.url === "/v4/calendar/semesters") {
      return response.end(JSON.stringify({ semesters: [{ code: "1151", start: "2026-02-01" }] }));
    }
    if (request.url !== "/v4/calendar/course-changes") return response.writeHead(404).end();
    queries.push(JSON.parse(await text(request)));
    return response.end(JSON.stringify({
      term: "1151", version: "import", unchanged: false,
      changes: [{ id: 1, course_no: "CS5140701", kind: "room", room: "IB-709", class_days: ["2026-07-22"] }],
    }));
  });
  await page.clock.setFixedTime("2026-07-20T07:00:00+08:00");
  await signIn(page);
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Add class table" }).click();
  const png = await readFile(join(__dirname, "fixtures/share-codes/SEVERAL_TERMS_WITH_SUMMER.png.base64"), "ascii");
  await (await chooser).setFiles({ name: "import.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  await page.getByRole("dialog").getByRole("button", { name: "Import", exact: true }).click();
  const table = page.getByRole("table", { name: "Class table" });
  await expect(table).toContainText("CS5140701");
  await expect.poll(() => queries).toContainEqual({
    term: "1151", courses: ["CS5140701", "CS5164701"], kinds: ["assessment", "online"],
  });
  await expect(table).toContainText("IB-709");
});

test("signing out stops course queries and the next student sees no changes from the previous account", async ({
  page, desktop, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering", { studentIds: [fakeStudentId, "NEW-STUDENT"] });
  const requests: { at: number; body: unknown }[] = [];
  let offline = false;
  backendHandler.respond = withTeachingTerm(semester, async (request, response) => {
    if (request.url !== "/v4/calendar/course-changes") return response.writeHead(404).end();
    const body = await text(request);
    requests.push({ at: Date.now(), body: body && JSON.parse(body) });
    if (offline) return response.destroy();
    return response.end(JSON.stringify({
      term: semester, version: "previous", unchanged: false,
      changes: [{ id: 1, course_no: courseNo, kind: "room", room: "IB-707", class_days: ["2026-07-20"] }],
    }));
  });
  await page.clock.setFixedTime("2026-07-20T07:00:00+08:00");
  await signIn(page);
  const table = page.getByRole("table", { name: "Class table" });
  await expect(table).toContainText("IB-707");
  await signOutInSettings(desktop, page);
  await expect(await loginScreen(page)).toBeVisible();
  offline = true;
  requests.length = 0;
  await skipStartupLogin(page);
  await page.getByRole("navigation").getByRole("button", { name: "Home", exact: true }).click();
  await page.keyboard.press("Control+R");
  await quiet(requests);
  expect(requests).toEqual([]);
  await expect(page.getByText("IB-707")).toHaveCount(0);
  await page.getByRole("main").getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(await signInToSchool(page, { studentId: "NEW-STUDENT" })).toHaveCount(0);
  await openClassTable(page);
  await expect(table).toContainText("IB-301");
  await expect.poll(() => requests[0]?.body).toEqual({
    term: semester, courses: [courseNo], kinds: ["assessment", "online"],
  });
  await expect(table).not.toContainText("IB-707");
});

test("with TigerSync off the signed-in timetable asks only for its courses and shows the cancellation without a room", async ({
  page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  const requests: unknown[] = [];
  backendHandler.respond = withTeachingTerm(semester, async (request, response) => {
    if (!request.url?.startsWith("/v4/calendar/course-changes")) return response.writeHead(404).end();
    const body = await text(request);
    requests.push({ method: request.method, url: request.url, authorization: request.headers.authorization,
      body: body && JSON.parse(body) });
    if (!request.headers.authorization || request.method !== "POST") return response.writeHead(401).end();
    return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
      term: semester, version: "cancelled", unchanged: false,
      changes: [
        { id: 1, course_no: courseNo, kind: "cancelled", periods: null, class_days: ["2026-07-20"] },
      ],
    }));
  });
  await page.clock.setFixedTime(new Date("2026-07-19T17:00:00Z"));
  await (await loginScreen(page)).getByRole("switch", { name: "Enable TigerSync" }).uncheck();
  await signIn(page);

  const table = page.getByRole("table", { name: "Class table" });
  await expect(table).toBeVisible();
  await expect.poll(() => requests[0]).toEqual({
    method: "POST", url: "/v4/calendar/course-changes", authorization: "Bearer fixture-access-token",
    body: { term: semester, courses: [courseNo], kinds: ["assessment", "online"] },
  });
  const monday = table.getByRole("row").filter({ hasText: "08:10" }).getByRole("cell").first();
  await expect(monday).toContainText("Cancelled");
  await expect(monday).toContainText("Software Eng");
  await expect(monday).not.toContainText("IB-301");
  await expect(table.getByRole("row").filter({ hasText: "09:10" }).getByRole("cell").nth(5))
    .toContainText("TR-202");
});

test("a late response for the school roster cannot replace changes after a manual addition", async ({
  page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  const gate = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const manual = "AC1013711";
  const queries: { at: number; courses: string[]; version?: string }[] = [];
  let hold = false;
  backendHandler.respond = withTeachingTerm(semester, async (request, response) => {
    if (request.url?.startsWith("/v4/course-catalog/")) return response.end(JSON.stringify({
      courses: [{ Semester: semester, CourseNo: manual, CourseName: "Calculus", Node: "M3", ClassRoomNo: "IB-202" }],
    }));
    if (request.url !== "/v4/calendar/course-changes") return response.writeHead(404).end();
    const query = JSON.parse(await text(request));
    queries.push({ at: Date.now(), ...query });
    const added = query.courses.includes(manual);
    if (hold && !added) {
      started.resolve();
      await gate.promise;
    }
    return response.end(JSON.stringify({
      term: semester, version: added ? "two" : "one", unchanged: false,
      changes: [{ id: 1, course_no: added ? manual : courseNo, kind: "room",
        room: added ? "IB-888" : "IB-555", class_days: ["2026-07-20"] }],
    }));
  });
  await page.clock.setFixedTime("2026-07-20T07:00:00+08:00");
  await signIn(page);
  const table = page.getByRole("table", { name: "Class table" });
  await expect(table).toContainText("IB-555");
  // A refresh shares a course-change request still in flight, so let the sign-in requests finish first.
  await quiet(queries);
  try {
    hold = true;
    await switchAwayAndBack(page);
    await started.promise;
    await page.getByRole("button", { name: "Add course", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Add course" });
    await dialog.getByRole("searchbox").fill("Calculus");
    const course = dialog.getByRole("button", { name: /Calculus/ });
    await course.click();
    await expect(course).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Escape");
    await expect(table).toContainText("IB-888");
    await expect(table).not.toContainText("IB-555");
    const first = queries.find(query => query.courses.includes(manual));
    expect(first?.courses).toEqual([manual, courseNo]);
    expect(first?.version).toBeUndefined();
  } finally {
    gate.resolve();
  }
  await quiet(queries);
  queries.length = 0;
  await page.getByRole("navigation").getByRole("button", { name: "Home", exact: true }).click();
  await expect(page.getByRole("region", { name: "Today", exact: true })).toContainText("IB-888");
  await expect.poll(() => queries[0]?.version).toBe("two");
});

test("returning to the window shows a class cancelled in the meantime", async ({
  page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  let changes: unknown[] = [];
  const requests: { at: number }[] = [];
  backendHandler.respond = withTeachingTerm(semester, (request, response) => {
    if (request.url !== "/v4/calendar/course-changes") return response.writeHead(404).end();
    requests.push({ at: Date.now() });
    return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ term: semester, version: "fixture", unchanged: false, changes }));
  });
  await page.clock.setFixedTime(new Date("2026-07-19T17:00:00Z"));
  await signIn(page);
  const monday = page.getByRole("table", { name: "Class table" })
    .getByRole("row").filter({ hasText: "08:10" }).getByRole("cell").first();
  await expect(monday).toContainText("IB-301");
  // A refresh shares a course-change request still in flight, so let the sign-in request finish first.
  await quiet(requests);

  changes = [{ id: 1, course_no: courseNo, kind: "cancelled", periods: null, class_days: ["2026-07-20"] }];
  await switchAwayAndBack(page);
  await expect(monday).toContainText("Cancelled");
  await expect(monday).not.toContainText("IB-301");
});

test("the timetable resolves overlapping room, time, assessment, online and note changes for the next Taipei occurrence", async ({
  page, desktop, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  backendHandler.respond = withTeachingTerm(semester, (request, response) => {
    if (request.url !== "/v4/calendar/course-changes") return response.writeHead(404).end();
    const monday = { course_no: courseNo, class_days: ["2026-07-20"] };
    const saturday = { course_no: courseNo, class_days: ["2026-07-25"] };
    return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
      term: semester, version: "fixture", unchanged: false,
      changes: [
        { ...monday, id: 1, kind: "room", room: "IB-401", periods: null },
        { ...monday, id: 8, kind: "room", room: "IB-502", periods: ["2"] },
        { ...monday, id: 9, kind: "room", room: "IB-999", periods: ["3"] },
        { ...monday, id: 10, kind: "cancelled", periods: ["1"] },
        { ...monday, id: 11, kind: "start", start: "08:30", periods: ["2"] },
        { ...monday, id: 12, kind: "end", end: "09:45", periods: null },
        { ...monday, id: 13, kind: "assessment", note_zh: "錯誤評量", note_en: "Wrong exam", periods: ["1"] },
        { ...monday, id: 14, kind: "assessment", note_zh: "期中考", note_en: "Midterm exam", periods: ["2"] },
        { ...monday, id: 15, kind: "note", note_zh: "請帶計算機", note_en: "Bring a calculator", periods: null },
        { ...saturday, id: 16, kind: "room", room: "TR-303", periods: null },
        { ...saturday, id: 17, kind: "online", periods: ["2"] },
        { ...saturday, id: 18, kind: "online", periods: [], note_zh: "Wrong online class" },
        { ...saturday, id: 19, kind: "start", start: "10:15", periods: null },
        { ...saturday, id: 20, kind: "end", end: "09:45", periods: null },
        { ...monday, id: 21, kind: "cancelled", class_days: ["2026-07-19", "2026-08-02"] },
      ],
    }));
  });
  await page.clock.setFixedTime(new Date("2026-07-19T17:00:00Z"));
  await signIn(page);

  const table = page.getByRole("table", { name: "Class table" });
  const monday = table.getByRole("row").filter({ hasText: "08:10" }).getByRole("cell").first();
  await expect(monday).toContainText("IB-502");
  await expect(monday).toContainText("08:30–09:45");
  const assessedName = monday.getByText("Software Eng", { exact: true });
  const movedRoom = monday.getByText("IB-502", { exact: true });
  await page.emulateMedia({ colorScheme: "light" });
  await expect(assessedName).toHaveCSS("text-decoration-style", "dashed");
  await expect(assessedName).toHaveCSS("text-decoration-color", "rgb(168, 71, 63)");
  await expect(movedRoom).toHaveCSS("color", "rgb(124, 45, 18)");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(assessedName).toHaveCSS("text-decoration-color", "rgb(239, 170, 162)");
  await expect(movedRoom).toHaveCSS("color", "rgb(253, 186, 116)");
  await expect(monday.getByRole("button", { name: /Software Eng.*Assessment/ })).toBeVisible();
  await expect(monday).not.toContainText(/Cancelled|IB-301|IB-401|IB-999/);
  await monday.getByText("Course changes", { exact: true }).click();
  await expect(monday.getByText("Bring a calculator")).toBeVisible();
  await expect(monday.getByText("Midterm exam")).toBeVisible();
  await expect(monday.getByText("Wrong exam")).toHaveCount(0);
  await monday.getByRole("button").click();
  const detail = page.getByRole("dialog", { name: "Software Eng" });
  await page.emulateMedia({ colorScheme: "light" });
  for (const value of ["IB-502", "08:30–09:45"]) {
    await expect(detail.getByText(value, { exact: true })).toHaveCSS("color", "rgb(124, 45, 18)");
  }
  await expect(detail.getByText(/Bring a calculator/)).toBeVisible();
  await expect(detail.getByText(/Midterm exam/)).toBeVisible();
  await expect(detail.getByText("Online", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  const editor = page.getByRole("dialog", { name: "Rename" });
  await expect(editor).toBeHidden();
  await openCourseEditor(monday.getByRole("button", { name: /Software Eng/ }));
  await expect(editor.getByText("Default: Software Engineering")).toBeVisible();
  await editor.getByLabel("Course name").fill("Software Lab");
  await editor.getByRole("button", { name: "Confirm", exact: true }).click();
  await openCourseEditor(page.getByRole("table").getByRole("button", { name: /^Software Lab/ }).first(), "Edit color");
  const colorEditor = page.getByRole("dialog", { name: "Edit color" });
  await colorEditor.getByLabel("Custom color").fill("#da5514");
  await colorEditor.getByRole("button", { name: "Close", exact: true }).click();
  await expect(monday.getByRole("button", { name: /Software Lab.*Assessment.*IB-502/ }))
    .toHaveCSS("border-inline-start-color", "rgb(218, 85, 20)");
  await expect(monday.getByText("Midterm exam")).toBeVisible();

  const periodTwo = table.getByRole("row").filter({ hasText: "09:10" }).getByRole("cell");
  await expect(periodTwo.nth(4)).toContainText("Online");
  await expect(periodTwo.nth(4)).not.toContainText(/TR-303|TR-202|10:15|09:45/);
  await expect(periodTwo.nth(5)).toContainText("TR-202");
  await expect(periodTwo.nth(5)).not.toContainText("Cancelled");

  const settings = await openSettings(desktop, page, "general");
  const showRooms = settings.getByRole("switch", { name: "Show classrooms", exact: true });
  await showRooms.uncheck();
  await expect(movedRoom).toHaveCount(0);
  await expect(monday.getByText("Software Lab", { exact: true })).toHaveCSS("text-decoration-style", "dashed");
  await showRooms.check();
  await expect(movedRoom).toHaveCSS("color", "rgb(124, 45, 18)");
});

test("saved course changes remain available offline and disappear when the current feed replaces them", async ({
  backendOrigin, schoolOrigin, backendHandler, schoolHandler,
}, testInfo) => {
  const options = {
    systemLanguages: ["en-US"],
    testEndpoints: { backend: backendOrigin, school: schoolOrigin },
    testKeystore: "unavailable" as const,
  };
  const version = "first-feed";
  const path = "/v4/calendar/course-changes";
  const monday = (page: Page) => page.getByRole("table", { name: "Class table" })
    .getByRole("row").filter({ hasText: "08:10" }).getByRole("cell").first();
  schoolHandler.respond = fakeTimetable("Software Engineering");
  backendHandler.respond = withTeachingTerm(semester, (request, response) => {
    if (request.url !== path || !request.headers.authorization) return response.writeHead(404).end();
    return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
      term: semester, version, unchanged: false,
      changes: [{ id: 1, course_no: courseNo, kind: "room", room: "IB-502", class_days: ["2026-07-20"] }],
    }));
  });

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await page.clock.setFixedTime(new Date("2026-07-19T17:00:00Z"));
    await signIn(page);
    await expect(monday(page)).toContainText("IB-502");
  }, testInfo, options);

  let observedVersion: string | undefined;
  let mode = "unchanged";
  const requests: { at: number }[] = [];
  backendHandler.respond = withTeachingTerm(semester, async (request, response) => {
    if (request.url !== path) return response.writeHead(404).end();
    observedVersion = JSON.parse(await text(request)).version;
    requests.push({ at: Date.now() });
    if (mode === "wrong-term") return response.end(JSON.stringify({
      term: "1241", version: "different-term", unchanged: false,
      changes: [{ id: 2, course_no: courseNo, kind: "room", room: "IB-777", class_days: ["2026-07-20"] }],
    }));
    if (mode === "offline") return response.destroy();
    if (mode === "unchanged") return response.end(JSON.stringify({ version, unchanged: true }));
    return response.end(JSON.stringify({ term: semester, version: "next", unchanged: false, changes: [] }));
  });

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await page.clock.setFixedTime(new Date("2026-07-19T17:00:00Z"));
    await signIn(page);
    await expect.poll(() => observedVersion).toBe(version);
    await expect(monday(page)).toContainText("IB-502");

    const refresh = page.getByRole("button", { name: "Refresh", exact: true });
    for (mode of ["offline", "wrong-term"]) {
      await quiet(requests);
      observedVersion = undefined;
      await refresh.click();
      await expect.poll(() => observedVersion).toBe(version);
      await expect(monday(page)).toContainText("IB-502");
    }

    await quiet(requests);
    mode = "cleared";
    await refresh.click();
    await expect(monday(page)).toContainText("IB-301");
    await expect(monday(page)).not.toContainText(/IB-502|IB-777/);
  }, testInfo, options);
});

test("a conflicting course block keeps its weekly rooms and still marks an assessment", async ({
  page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering", { overlap: true });
  backendHandler.respond = withTeachingTerm(semester, (request, response) => {
    if (request.url !== "/v4/calendar/course-changes") return response.writeHead(404).end();
    const meeting = { course_no: courseNo, class_days: ["2026-07-20"], periods: ["1"] };
    return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
      term: semester, version: "fixture", unchanged: false,
      changes: [
        { ...meeting, id: 1, kind: "room", room: "IB-502" },
        { ...meeting, id: 2, kind: "assessment", note_zh: "小考" },
      ],
    }));
  });
  await page.clock.setFixedTime(new Date("2026-07-19T17:00:00Z"));
  await signIn(page);

  const table = page.getByRole("table", { name: "Class table" });
  const firstPeriod = table.getByRole("row").filter({ hasText: "08:10" }).getByRole("cell").first();
  const overlap = table.getByRole("row").filter({ hasText: "09:10" }).getByRole("cell").first();
  await expect(firstPeriod).toContainText("Assessment");
  await expect(firstPeriod).toContainText("IB-301");
  await expect(overlap).toContainText("Networks");
  await expect(table.getByText("IB-502")).toHaveCount(0);
});

test("an old bilingual profile shows its latest nonempty course name across languages", async ({
  backendOrigin, schoolOrigin, schoolHandler,
}, testInfo) => {
  schoolHandler.respond = fakeTimetable("Software Engineering", { extraCourses: [
    { courseNo: "CS2222222", courseName: "Networks", node: "T3", room: "IB-100" },
    { courseNo: "CS3333333", courseName: "Geometry", node: "W3", room: "IB-200" },
  ] });
  const path = desktopProfilePath(testInfo, "feature-cache/personal/timetable/course-overrides.json");
  const editedAt = "2026-01-12T00:00:00Z";
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify({
    lastUpdatedAt: editedAt,
    data: {
      owner: createHash("sha256").update(fakeStudentId).digest("hex"),
      courses: {
        [`client:${semester}:${courseNo}`]: { names: {
          en: { value: "Older alias", editedAt: "2026-01-10T00:00:00Z", synced: true },
          zh: { value: "軟體設計", editedAt, synced: true },
        } },
        [`client:${semester}:CS2222222`]: { names: {
          en: { value: "Surviving alias", editedAt: "2026-01-01T00:00:00Z" },
          zh: { value: null, editedAt },
        } },
        [`client:${semester}:CS3333333`]: { names: {
          en: { value: "English tie", editedAt }, zh: { value: "Chinese tie", editedAt },
        } },
      },
    },
  }));
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await signIn(page);
    const tiles = page.getByRole("table").getByRole("button", { name: /^軟體設計/ });
    await expect(tiles).toHaveCount(3);
    const settings = await openSettings(desktop, page, "general");
    await settings.getByRole("combobox", { name: "Language" }).selectOption("zh-Hant");
    await expect(page.locator("html")).toHaveAttribute("lang", "zh-Hant");
    await expect(tiles).toHaveCount(3);
    await expect(page.getByRole("button", { name: /^Surviving alias/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /^English tie/ })).toBeVisible();
  }, testInfo, { systemLanguages: ["en-US"], testEndpoints: { backend: backendOrigin, school: schoolOrigin } });
});

test("a course display name applies to every meeting and can be restored to its school name", async ({
  page, desktop, schoolHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  await signIn(page);

  const table = page.getByRole("table", { name: "Class table" });
  await openCourseEditor(table.getByRole("button", { name: /^Software Eng/ }).first());
  const editor = page.getByRole("dialog", { name: "Rename" });
  await expect(editor.getByText("Default: Software Engineering")).toBeVisible();
  await expect(editor.getByLabel("Course name")).toHaveValue("Software Engineering");
  await expect(editor.getByLabel("Custom color")).toHaveCount(0);
  await editor.getByLabel("Course name").fill("Software Lab");
  await editor.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(editor).toBeHidden();
  await expect(table.getByRole("button", { name: /^Software Lab/ })).toHaveCount(3);

  const settings = await openSettings(desktop, page, "general");
  await settings.getByRole("combobox", { name: "Language" }).selectOption("zh-Hant");
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-Hant");
  await expect(page.getByRole("table").getByRole("button", { name: /^Software Lab/ })).toHaveCount(3);
  await page.getByRole("button", { name: /^Software Lab/ }).first().click({ button: "right" });
  await page.getByRole("menuitem", { name: "重新命名" }).click();
  const chineseEditor = page.getByRole("dialog", { name: "重新命名" });
  await expect(chineseEditor.getByRole("textbox")).toHaveValue("Software Lab");
  await chineseEditor.getByRole("button", { name: "回復預設值" }).click();
  await expect(page.getByRole("table").getByRole("button", { name: /^Software Engineering/ })).toHaveCount(3);
  await settings.getByRole("combobox", { name: "語言 (Language)" }).selectOption("en");
  await expect(table.getByRole("button", { name: /^Software Eng/ })).toHaveCount(3);
});

test("picking a palette swatch immediately recolors every course meeting", async ({ page, schoolHandler }) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  await signIn(page);
  const tiles = page.getByRole("table").getByRole("button", { name: /^Software Eng/ });
  await openCourseEditor(tiles.first(), "Edit color");
  const picker = page.getByRole("dialog", { name: "Edit color" });
  await expect(picker.getByRole("button", { name: /^Color [0-9]+$/ })).toHaveCount(20);
  const teal = picker.getByRole("button", { name: "Color 2", exact: true });
  await teal.click();
  await expect(picker).toBeHidden();
  for (const tile of await tiles.all()) {
    await expect(tile).toHaveCSS("background-color", "rgba(78, 205, 196, 0.4)");
  }
  await openCourseEditor(tiles.first(), "Edit color");
  await expect(teal).toHaveAttribute("aria-pressed", "true");
  await expect(picker.getByLabel("Custom color")).toHaveValue("#4ecdc4");
});

test("a course color applies to every meeting and restoring it keeps the display name", async ({
  page, schoolHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  await signIn(page);

  const table = page.getByRole("table", { name: "Class table" });
  const course = table.getByRole("button", { name: /^Software Eng/ });
  const defaultColor = await course.first().evaluate((tile) => getComputedStyle(tile).borderInlineStartColor);
  await openCourseEditor(course.first());
  const editor = page.getByRole("dialog", { name: "Rename" });
  await editor.getByLabel("Course name").fill("Software Lab");
  await editor.getByRole("button", { name: "Confirm", exact: true }).click();
  await openCourseEditor(page.getByRole("table").getByRole("button", { name: /^Software Lab/ }).first(), "Edit color");
  const colorEditor = page.getByRole("dialog", { name: "Edit color" });
  await colorEditor.getByLabel("Custom color").fill("#da5514");
  await expect(page.locator(".timetable-meeting").filter({ hasText: "Software Lab" }).first())
    .toHaveCSS("background-color", "rgba(218, 85, 20, 0.4)");
  await colorEditor.getByRole("button", { name: "Close", exact: true }).click();
  await expect(editor).toBeHidden();

  const renamed = table.getByRole("button", { name: /^Software Lab/ });
  await expect(renamed).toHaveCount(3);
  for (const tile of await renamed.all()) {
    await expect(tile).toHaveCSS("border-inline-start-color", "rgb(218, 85, 20)");
  }
  await renamed.first().click();
  const detail = page.getByRole("dialog", { name: "Software Lab" });
  await expect(detail.getByRole("separator")).toHaveCSS("background-color", "rgb(218, 85, 20)");
  await page.keyboard.press("Escape");
  await openCourseEditor(renamed.first(), "Edit color");
  await colorEditor.getByRole("button", { name: "Reset" }).click();
  await expect(colorEditor).toBeHidden();
  await expect(renamed.first()).toHaveCSS("border-inline-start-color", defaultColor);
});

test("course customizations survive an offline relaunch and are cleared on sign-out", async ({
  backendOrigin, schoolOrigin, schoolHandler,
}, testInfo) => {
  test.slow(); // Over 10 seconds of real time even on an idle computer.
  const options = {
    systemLanguages: ["en-US"],
    testEndpoints: { backend: backendOrigin, school: schoolOrigin },
    testKeystore: "available" as const,
  };
  const live = fakeTimetable("Software Engineering");
  schoolHandler.respond = live;

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await signIn(page);
    const table = page.getByRole("table", { name: "Class table" });
    await openCourseEditor(table.getByRole("button", { name: /^Software Eng/ }).first());
    const editor = page.getByRole("dialog", { name: "Rename" });
    await editor.getByLabel("Course name").fill("Software Lab");
    await editor.getByRole("button", { name: "Confirm", exact: true }).click();
    await openCourseEditor(page.getByRole("table").getByRole("button", { name: /^Software Lab/ }).first(), "Edit color");
    const colorEditor = page.getByRole("dialog", { name: "Edit color" });
    await colorEditor.getByLabel("Custom color").fill("#da5514");
    await colorEditor.getByRole("button", { name: "Close", exact: true }).click();
    await expect(table.getByRole("button", { name: /^Software Lab/ }).first())
      .toHaveCSS("border-inline-start-color", "rgb(218, 85, 20)");
  }, testInfo, options);

  schoolHandler.respond = (request) => request.destroy();
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await openClassTable(page);
    await expectOffline(page);
    const table = page.getByRole("table", { name: "Class table" });
    await expect(table.getByRole("button", { name: /^Software Lab/ }).first())
      .toHaveCSS("background-color", "rgba(218, 85, 20, 0.4)");
    await expect(table.getByRole("button", { name: /^Software Lab/ }).first())
      .toHaveCSS("border-inline-start-color", "rgb(218, 85, 20)");

    // The edits never reached TigerSync, so Sign out asks before deleting them.
    const settings = await signOutInSettings(desktop, page);
    await settings.getByRole("alertdialog", { name: "Sign out", exact: true })
      .getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(await loginScreen(page)).toBeVisible();
    await expect(stat(desktopProfilePath(testInfo, "school-credentials.json")))
      .rejects.toMatchObject({ code: "ENOENT" });
    schoolHandler.respond = live;
    await signIn(page);
    const course = table.getByRole("button", { name: /^Software Eng/ }).first();
    await expect(course).toBeEnabled();
    await expect(course).not.toHaveCSS("border-inline-start-color", "rgb(218, 85, 20)");
    await openCourseEditor(course);
    const editor = page.getByRole("dialog", { name: "Rename" });
    await expect(editor.getByRole("button", { name: "Reset to default" })).toHaveCount(0);
    await editor.getByRole("button", { name: "Cancel" }).click();
    await openCourseEditor(course, "Edit color");
    await expect(page.getByRole("dialog").getByRole("button", { name: "Reset" })).toBeDisabled();
  }, testInfo, options);
});

test("TigerSync uploads school meetings and reconciles independent course edits", async ({
  page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  const courseKey = "client:1232:CS1234567";
  const payloads: unknown[] = [];
  let revision = 1;
  let name = "Phone Name";
  let color = "#3164b8";
  const pages: Array<string | null> = [];
  let extraCourse = false;
  backendHandler.respond = withFakeTigerDuckLogin(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const json = (value: unknown) => response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(value));
    if (request.headers.authorization !== "Bearer fixture-access-token") return response.writeHead(401).end();
    if (url.pathname.endsWith("/preferences")) return json({});
    if (url.pathname === "/v4/sync/revision") return json({ revision });
    if (url.pathname === "/v4/sync/full") return json({
      current_revision: revision,
      courses: extraCourse ? [{
        course_key: "client:1232:CS7654321", course_name: "Phone Elective",
        source: "user_added", schedule_json: { "2": ["3"] }, classroom_map: { "2-3": "TR-500" },
      }] : [],
      course_overrides: [{ course_key: courseKey, custom_names: { en: name }, color_hex: color }],
      assignments: [],
      assignment_overrides: [],
    });
    if (url.pathname === "/v4/sync") {
      const since = url.searchParams.get("since_revision");
      pages.push(since);
      if (since === "1" && revision === 3) return json({
        current_revision: 3, returned_until_revision: 2, has_more: true,
        changes: [{ revision: 2, entity_type: "assignment", entity_id: "assignment-1", operation: "upsert", payload: {} }],
      });
      return json({
        current_revision: revision, returned_until_revision: revision, has_more: false,
        changes: [{ revision, entity_type: "course_override", entity_id: "course-1", operation: "upsert", payload: { fields: ["custom_name"] } }],
      });
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    if (url.pathname === "/v4/sync/courses/upload") {
      payloads.push(JSON.parse(Buffer.concat(chunks).toString()));
      return json({ accepted_keys: [courseKey] });
    }
    if (decodeURIComponent(url.pathname) === "/v4/sync/courses/" + courseKey + "/override") {
      const body = JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown>;
      payloads.push(body);
      if (typeof body.custom_name === "string") name = body.custom_name;
      // The server already has a newer color edit from a second device.
      return json({ custom_names: { en: name }, color_hex: color, applied: body.custom_name ? ["custom_name"] : [] });
    }
    response.writeHead(404).end();
  });

  await signIn(page);
  const table = page.getByRole("table", { name: "Class table" });
  await expect(table.getByRole("button", { name: /^Phone Name/ }).first())
    .toHaveCSS("border-inline-start-color", "rgb(49, 100, 184)");
  await expect.poll(() => payloads).toContainEqual(expect.objectContaining({
    roster_terms: ["1232"],
    courses: [expect.objectContaining({
      semester: "1232", course_no: "CS1234567", course_name: "Software Engineering",
      schedule_json: { "1": ["1", "2"], "6": ["2"], "7": ["2"] },
      classroom_map: { "1-1": "IB-301", "1-2": "IB-301", "6-2": "TR-202", "7-2": "TR-202" },
    })],
  }));

  await openCourseEditor(table.getByRole("button", { name: /^Phone Name/ }).first());
  const editor = page.getByRole("dialog", { name: "Rename" });
  await editor.getByLabel("Course name").fill("Desktop Name");
  await editor.getByRole("button", { name: "Confirm", exact: true }).click();
  await openCourseEditor(page.getByRole("table").getByRole("button", { name: /^Desktop Name/ }).first(), "Edit color");
  const colorEditor = page.getByRole("dialog", { name: "Edit color" });
  await colorEditor.getByLabel("Custom color").fill("#da5514");
  await colorEditor.getByRole("button", { name: "Close", exact: true }).click();
  await expect.poll(() => payloads).toContainEqual({ custom_name: "Desktop Name", locale: "en", age_ms: expect.any(Number) });
  await expect.poll(() => payloads).toContainEqual({ color_hex: "#da5514", age_ms: expect.any(Number) });
  await expect(table.getByRole("button", { name: /^Desktop Name/ }).first())
    .toHaveCSS("border-inline-start-color", "rgb(49, 100, 184)");

  revision = 3;
  name = "Phone Follow-up";
  color = "#26a269";
  extraCourse = true;
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(table.getByRole("button", { name: /^Phone Follow-up/ }).first())
    .toHaveCSS("border-inline-start-color", "rgb(38, 162, 105)");
  await expect(table.getByRole("button", { name: /^Phone Elective/ })).toContainText("TR-500");
  expect([...new Set(pages)]).toEqual(["1", "2"]);
});

test("TigerSync stops both directions while off and checks conflicts after a stale revision", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  const courseKey = "client:1232:CS1234567";
  let revision = 1;
  let phoneName = "Shared Name";
  const syncRequests: string[] = [];
  const preferences: unknown[] = [];
  backendHandler.respond = withFakeTigerDuckLogin(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const reply = (status: number, value: unknown) =>
      response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
    if (url.pathname.endsWith("/preferences")) {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      preferences.push(JSON.parse(Buffer.concat(chunks).toString()));
      return reply(200, {});
    }
    if (!url.pathname.startsWith("/v4/sync")) return reply(404, {});
    syncRequests.push(`${request.method} ${url.pathname}${url.search}`);
    if (url.pathname === "/v4/sync/revision") return reply(200, { revision });
    if (url.pathname === "/v4/sync/courses/upload") return reply(200, { accepted_keys: [courseKey] });
    if (url.pathname === "/v4/sync") return reply(409, { error: "sync_revision_expired" });
    if (url.pathname === "/v4/sync/full") return reply(200, {
      current_revision: revision,
      courses: [{ course_key: courseKey, course_name: "Software Engineering", enrollment_status: "enrolled" }],
      course_overrides: [{ course_key: courseKey, custom_names: { en: phoneName } }],
      assignments: [],
      assignment_overrides: [],
    });
    return reply(404, {});
  });

  await signIn(page);
  const table = page.getByRole("table", { name: "Class table" });
  await expect(table.getByRole("button", { name: /^Shared Name/ }).first()).toBeVisible();
  await expect.poll(() => syncRequests).toContain("POST /v4/sync/courses/upload");
  const settings = await openSettings(desktop, page, "tigersync");
  const master = settings.getByRole("switch", { name: "Sync course information" });
  await expect(master).toBeChecked();
  const classTableSync = settings.getByRole("switch", { name: "Class table" });
  const names = settings.getByRole("switch", { name: "Custom course names" });
  const colors = settings.getByRole("switch", { name: "Course colours" });
  await expect(classTableSync).toBeChecked();
  await expect(names).toHaveCount(0);
  await expect(colors).toHaveCount(0);
  await expect(settings.getByRole("switch", { name: "Assignments", exact: true })).toBeChecked();
  await master.click();
  await expect.poll(() => preferences.at(-1)).toMatchObject({ cloud_sync_enabled: false });
  const before = syncRequests.length;

  revision = 30;
  phoneName = "New Phone Name";
  await page.getByRole("button", { name: "Class table", exact: true }).click();
  await expect(page.getByRole("button", { name: "Refresh", exact: true })).toBeEnabled();
  await openCourseEditor(table.getByRole("button", { name: /^Shared Name/ }).first());
  const editor = page.getByRole("dialog", { name: "Rename" });
  await editor.getByLabel("Course name").fill("Local While Off");
  await editor.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(table.getByRole("button", { name: /^Local While Off/ }).first()).toBeVisible();
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.getByRole("button", { name: "Refresh", exact: true })).toBeEnabled();
  await openSettings(desktop, page, "tigersync");
  await expect(master).not.toBeChecked();
  expect(syncRequests).toHaveLength(before);

  await master.click();
  await expect.poll(() => syncRequests).toContain("GET /v4/sync?since_revision=1&limit=100");
  await expect.poll(() => syncRequests.slice(before)).toContain("GET /v4/sync/full");
  const conflict = settings.getByRole("alertdialog", { name: "Sync conflict", exact: true });
  await expect(conflict).toHaveAccessibleDescription(
    "Sync was re-enabled and your local data differs from the server: Custom names: different on server",
  );
  expect(syncRequests.some((path) => path.startsWith("PATCH /v4/sync"))).toBe(false);
  await conflict.getByRole("button", { name: "Use server", exact: true }).click();
  await expect(conflict).toBeHidden();
  await page.getByRole("button", { name: "Class table", exact: true }).click();
  await expect(table.getByRole("button", { name: /^New Phone Name/ }).first()).toBeVisible();
});

test("Use local resets the term and reuploads school courses without creating hides", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  let remoteOnly = false;
  const mutations: string[] = [];
  const uploads: unknown[] = [];
  backendHandler.respond = withFakeTigerDuckLogin(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const reply = (value: unknown) => response.writeHead(200, { "content-type": "application/json" })
      .end(JSON.stringify(value));
    if (url.pathname.endsWith("/preferences")) return reply({});
    if (url.pathname === "/v4/sync/revision") return reply({ revision: remoteOnly ? 2 : 1 });
    if (url.pathname === "/v4/sync") {
      return reply({ returned_until_revision: 2, has_more: false, changes: [
        { entity_type: "course", operation: "upsert", payload: {} },
      ] });
    }
    if (url.pathname === "/v4/sync/full") return reply({
      current_revision: remoteOnly ? 2 : 1,
      courses: [
        { course_key: "client:1232:CS1234567", course_name: "Software Engineering" },
        ...remoteOnly ? [{ course_key: "client:1232:CS7654321", course_name: "Phone Elective" }] : [],
      ],
      course_overrides: [], assignments: [], assignment_overrides: [],
    });
    if (request.method === "DELETE") {
      mutations.push(`${url.pathname}${url.search}`);
      return reply({ applied: true, reset_hlc: 123 });
    }
    if (url.pathname === "/v4/sync/courses/upload") {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      uploads.push(JSON.parse(Buffer.concat(chunks).toString()));
      return reply({});
    }
    return response.writeHead(404).end();
  });
  await signIn(page);
  await expect.poll(() => uploads.length).toBeGreaterThan(0);
  const settings = await openSettings(desktop, page, "tigersync");
  const master = settings.getByRole("switch", { name: "Sync course information" });
  await master.click();
  await expect(master).not.toBeChecked();
  remoteOnly = true;
  const uploadsBefore = uploads.length;
  await master.click();
  const conflict = settings.getByRole("alertdialog", { name: "Sync conflict", exact: true });
  await expect(conflict).toHaveAccessibleDescription(
    "Sync was re-enabled and your local data differs from the server: Courses: 1 server-only",
  );
  await conflict.getByRole("button", { name: "Use local", exact: true }).click();
  await expect(conflict).toBeHidden();
  await expect.poll(() => uploads.length).toBeGreaterThan(uploadsBefore);
  expect(mutations).toEqual(["/v4/sync/courses?semester=1232&age_ms=0"]);
  expect(uploads.at(-1)).toMatchObject({
    roster_terms: ["1232"], courses: [{ course_no: "CS1234567" }],
  });
});

test("sharing either semester after rollover preserves manual additions and hidden school courses", async ({ page, desktop, backendHandler, schoolHandler }) => {
  const studentId = "B12201001";
  schoolHandler.respond = fakeTimetable("Algorithms", { term: "1222", courseNo: "CS7654321", studentIds: [studentId] });
  backendHandler.respond = withFakeTigerDuckLogin((request, response) => {
    if (!request.url?.startsWith("/v4/course-catalog/1222?")) return response.writeHead(404).end();
    response.writeHead(200).end(JSON.stringify({ courses: [
      { Semester: "1222", CourseNo: "CS5550001", CourseName: "Field lab", Node: "R2" },
    ] }));
  });
  await expect(await signInToSchool(page, { studentId })).toHaveCount(0);
  await openClassTable(page);
  const hidden = page.getByRole("button", { name: /^Algorithms/ });
  await hidden.first().click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await expect(hidden).toHaveCount(0);
  await page.getByRole("button", { name: "Add course", exact: true }).click();
  await page.getByRole("searchbox").fill("Field lab");
  await page.getByRole("button", { name: /Field lab/ }).click();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  const manual = page.getByRole("table").getByRole("button", { name: /Field lab/ });
  await expect(manual).toBeVisible();
  schoolHandler.respond = fakeTimetable("Next roster", { historical: true, studentIds: [studentId] });
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.getByRole("button", { name: /^Next roster/ }).first()).toBeVisible();
  await expect(manual).toHaveCount(0);
  await desktop.evaluate(({ clipboard }) => {
    let copied = "";
    clipboard.writeText = async text => { copied = text; };
    clipboard.readText = async () => copied;
  });
  const terms = [
    { semester: "1232", courseNos: [courseNo] },
    { semester: "1222", courseNos: ["CS5550001"] },
  ];
  for (const term of terms) {
    if (term.semester === "1222") {
      await page.getByRole("button", { name: "Semester 1232" }).click();
      await page.getByRole("menuitem", { name: "1222", exact: true }).click();
      await expect(manual).toBeVisible();
      await expect(hidden).toHaveCount(0);
    }
    await page.getByRole("button", { name: "Share class table" }).click();
    const share = page.getByRole("dialog", { name: "Share class table" });
    for (const selection of ["all", "1232", "1222"]) {
      await share.getByRole("combobox").selectOption(selection);
      await share.getByRole("button", { name: "Copy link" }).click();
      await expect(share.getByRole("status")).toHaveText("Link copied");
      const link = await desktop.evaluate(({ clipboard }) => clipboard.readText());
      expect(decodeTimetableShare(link).terms).toEqual(
        selection === "all" ? terms : terms.filter(row => row.semester === selection),
      );
    }
    await share.getByRole("button", { name: "Done" }).click();
  }
});

test("catalog rejects a third course in one period and permits adjacent or double bookings", async ({ page, backendHandler, schoolHandler }) => {
  schoolHandler.respond = fakeTimetable("Physics", { overlap: true });
  backendHandler.respond = withFakeTigerDuckLogin((request, response) => {
    if (!request.url?.startsWith("/v4/course-catalog/")) return response.writeHead(404).end();
    response.writeHead(200).end(JSON.stringify({ courses: [
      { Semester: semester, CourseNo: "CS5550001", CourseName: "Lab triple", Node: "M2" },
      { Semester: semester, CourseNo: "CS5550002", CourseName: "Lab double", Node: "M1, M3" },
    ] }));
  });
  await signIn(page);
  await page.getByRole("button", { name: "Add course", exact: true }).click();
  await page.getByRole("searchbox").fill("Lab");
  const triple = page.getByRole("button", { name: /Lab triple/ });
  await triple.click();
  await expect(page.getByRole("alertdialog")).toContainText("triple conflicts");
  await page.getByRole("alertdialog").getByRole("button").click();
  await expect(triple).toHaveAttribute("aria-pressed", "false");
  const double = page.getByRole("dialog", { name: "Add course" }).getByRole("button", { name: /Lab double/ });
  await double.click();
  await expect(double).toHaveAttribute("aria-pressed", "true");
});

persistedSessionTest("a catalog course keeps its palette fill through an offline relaunch", async ({
  page, desktop, desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  schoolHandler.respond = fakeTimetable("School course");
  backendHandler.respond = withFakeTigerDuckLogin((request, response) => {
    if (request.url === `/v4/course-catalog/${semester}?language=en` && request.headers.authorization) {
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
        // Sorts before the school course and hashes to the same palette slot.
        courses: [{ Semester: semester, CourseNo: "AC1013711", CourseName: "Calculus",
          CourseTeacher: "John Wang", CreditPoint: "3", Node: "T3", ClassRoomNo: "IB-202" }],
        colleges: [], dimensions: [],
      }));
    } else response.writeHead(404).end();
  });
  await signIn(page);
  await page.getByRole("button", { name: "Add course", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Add course" });
  await dialog.getByRole("searchbox").fill("wang");
  await dialog.getByRole("button", { name: "Filters" }).click();
  await dialog.getByRole("checkbox", { name: "EMI courses" }).check();
  await expect(dialog.getByText("No matching courses found")).toBeVisible();
  await dialog.getByRole("button", { name: "Reset", exact: true }).click();
  await dialog.getByRole("button", { name: "Filters" }).click();
  await dialog.getByRole("button", { name: /Calculus/ }).click();
  await expect(dialog.getByRole("button", { name: /Calculus/ })).toHaveAttribute("aria-pressed", "true");
  await dialog.getByRole("button", { name: /Calculus/ }).click();
  await expect(dialog.getByRole("button", { name: /Calculus/ })).toHaveAttribute("aria-pressed", "false");
  await dialog.getByRole("button", { name: /Calculus/ }).click();
  await expect(dialog.getByRole("button", { name: /Calculus/ })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  const table = page.getByRole("table", { name: "Class table" });
  await expect(table.getByRole("button", { name: /Calculus/ })).toContainText("IB-202");
  await expect(table.getByRole("button", { name: /Calculus/ }).getByText("John Wang")).toBeVisible();
  const fill = "rgba(78, 205, 196, 0.4)";
  await expect(table.getByRole("button", { name: /Calculus/ })).toHaveCSS("background-color", fill);
  await desktop.close();
  schoolHandler.respond = request => request.destroy();
  await withDesktop(async app => {
    const next = await app.firstWindow();
    await openClassTable(next);
    const restored = next.getByRole("table", { name: "Class table" });
    await expect(restored.getByRole("button", { name: /School course/ }).first())
      .toHaveCSS("background-color", "rgba(255, 107, 107, 0.4)");
    const calculus = restored.getByRole("button", { name: /Calculus/ });
    await expect(calculus).toContainText("IB-202");
    await expect(calculus).toHaveCSS("background-color", fill);
  }, testInfo, desktopOptions);
});

test("Appearance reassigns every course color only after confirmation and keeps the colors offline", async ({
  desktopOptions, schoolHandler,
}, testInfo) => {
  schoolHandler.respond = fakeTimetable("Geometry", { extraCourses: [
    { courseNo: "CS1234549", courseName: "Logic", node: "W1", room: "IB-102" },
  ] });
  const options = { ...desktopOptions, testKeystore: "available" as const };
  const names = ["Geometry", "Logic"];
  const custom = "rgb(218, 85, 20)";
  const colors: string[] = [];
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await signIn(page);
    const tiles = names.map(name => page.getByRole("button", { name: new RegExp("^" + name) }).first());
    for (const tile of tiles) {
      await openCourseEditor(tile, "Edit color");
      const editor = page.getByRole("dialog", { name: "Edit color" });
      await editor.getByLabel("Custom color").fill("#da5514");
      await editor.getByRole("button", { name: "Close", exact: true }).click();
      await expect(tile).toHaveCSS("border-inline-start-color", custom);
    }
    const settings = await openSettings(desktop, page, "appearance");
    const reset = settings.getByRole("button", { name: "Reassign course colors", exact: true });
    const alert = settings.getByRole("alertdialog", { name: "Reassign course colors?" });
    await reset.click();
    await alert.getByRole("button", { name: "Cancel" }).click();
    await expect(alert).toBeHidden();
    for (const tile of tiles) await expect(tile).toHaveCSS("border-inline-start-color", custom);
    await reset.click();
    await alert.getByRole("button", { name: "Confirm" }).click();
    for (const tile of tiles) {
      await expect(tile).not.toHaveCSS("border-inline-start-color", custom);
      colors.push(await tile.evaluate(el => getComputedStyle(el).borderInlineStartColor));
    }
    expect(colors[0]).not.toBe(colors[1]);
  }, testInfo, options);
  schoolHandler.respond = request => request.destroy();
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await openClassTable(page);
    for (const [i, name] of names.entries()) {
      await expect(page.getByRole("button", { name: new RegExp("^" + name) }).first())
        .toHaveCSS("border-inline-start-color", colors[i]);
    }
  }, testInfo, options);
});

test("reassigning a known Moodle course restores its Moodle color offline", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  const roster = fakeTimetable("Algorithms", { term: "1142", courseNo: "CS100001" });
  const moodle = fakeAssignmentSchool();
  schoolHandler.respond = (request, response) => request.url?.startsWith("/webservice/")
    ? moodle(request, response) : roster(request, response);
  backendHandler.respond = fakeTeachingTerm;
  const options = { ...desktopOptions, testKeystore: "available" as const };
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await expect(await signInToSchool(page)).toHaveCount(0);
    await expect(page.getByText("Graph traversal", { exact: true }).first()).toBeVisible();
    await openClassTable(page);
    await expect(page.getByRole("button", { name: /^Algorithms/ }).first()).toBeVisible();
  }, testInfo, options);
  schoolHandler.respond = request => request.destroy();
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await openClassTable(page);
    const settings = await openSettings(desktop, page, "appearance");
    await settings.getByRole("button", { name: "Reassign course colors" }).click();
    await settings.getByRole("alertdialog").getByRole("button", { name: "Confirm" }).click();
    // Moodle course ID 1 uses the second color in Mac's readable Moodle palette.
    await expect(page.getByRole("button", { name: /^Algorithms/ }).first())
      .toHaveCSS("border-inline-start-color", "rgb(94, 150, 207)");
  }, testInfo, options);
});

for (const scenario of ["round trip through TigerSync", "stay local with Class table off", "follow remote deletion", "toggle off after upload",
  "survive a pull while the upload is pending"]) {
  const enabled = scenario !== "stay local with Class table off";
  test(`manually added courses ${scenario}`, async ({
    page, desktop, schoolHandler, backendHandler, desktopOptions,
  }, testInfo) => {
    schoolHandler.respond = fakeTimetable("School course");
    const number = "AC1013711";
    const key = `client:${semester}:${number}`;
    const uploads: Record<string, unknown>[] = [];
    let serverCourses: unknown[] = [];
    let revision = 1;
    let rejectAdd = scenario === "survive a pull while the upload is pending";
    const removes: string[] = [];
    let revisions = 0;
    let settingsReads = 0;
    let classTableSync = true;
    backendHandler.respond = withFakeTigerDuckLogin(async (request, response) => {
      const path = new URL(request.url!, "http://localhost").pathname;
      const reply = (value: unknown) =>
        response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(value));
      if (path === `/v4/course-catalog/${semester}`) return reply({ courses: [
        { Semester: semester, CourseNo: number, CourseName: "Calculus", Node: "T3", ClassRoomNo: "IB-202",
          CourseTeacher: "John Wang", CreditPoint: "3" },
      ] });
      if (request.method === "DELETE") {
        removes.push(new URL(request.url!, "http://localhost").searchParams.get("kind") ?? "");
        serverCourses = [];
        revision++;
        return response.writeHead(204).end();
      }
      if (path === "/v4/sync") return reply({ returned_until_revision: revision, has_more: false,
        changes: [{ entity_type: "course", operation: "delete" }] });
      if (path === "/v4/sync/full") return reply({ current_revision: revision, courses: serverCourses,
        course_overrides: [], assignments: [], assignment_overrides: [] });
      if (path === "/v4/sync/revision") {
        revisions++;
        return reply({ revision });
      }
      if (path === "/v4/settings/schedule_display") {
        if (request.method === "GET") settingsReads++;
        return reply({ revision: 1, document: {} });
      }
      if (path.endsWith("/preferences") || path === "/v4/sync/courses/upload") {
        const chunks: Buffer[] = [];
        for await (const chunk of request) chunks.push(chunk);
        const body = JSON.parse(Buffer.concat(chunks).toString());
        if (path.endsWith("/preferences")) {
          classTableSync = body.sync_courses;
          return reply({});
        }
        uploads.push(body);
        if (rejectAdd && body.adds?.[0]?.course_key === key) return response.writeHead(503).end();
        if (body.adds?.[0]?.course_key === key) serverCourses = body.courses.map((row: object) =>
          ({ ...row, source: "user_added", enrollment_status: "enrolled" }));
        return reply({ accepted_keys: [key], adds: [{ course_key: key, applied: true }] });
      }
      response.writeHead(404).end();
    });
    await signIn(page);
    if (!enabled) {
      const settings = await openSettings(desktop, page, "tigersync");
      await settings.getByRole("switch", { name: "Class table" }).click();
      await expect.poll(() => classTableSync).toBe(false);
      await settings.close();
    }
    await page.getByRole("button", { name: "Add course", exact: true }).click();
    await page.getByRole("searchbox").fill("Calculus");
    const course = page.getByRole("dialog", { name: "Add course" }).getByRole("button", { name: /Calculus/ });
    await course.click();
    await expect(course).toHaveAttribute("aria-pressed", "true");
    if (scenario === "toggle off after upload") {
      await expect.poll(() => serverCourses.length).toBe(1);
      await course.click();
      await expect(course).toHaveAttribute("aria-pressed", "false");
      await expect.poll(() => removes).toEqual(["remove"]);
      await page.keyboard.press("Escape");
      const before = revisions;
      await page.getByRole("button", { name: "Refresh", exact: true }).click();
      await expect.poll(() => revisions).toBeGreaterThan(before);
      await expect(page.getByRole("table").getByRole("button", { name: /Calculus/ })).toHaveCount(0);
      serverCourses = [{ course_key: key, course_name: "Calculus from phone", schedule_json: { "2": ["3"] } }];
      revision++;
      await page.getByRole("button", { name: "Refresh", exact: true }).click();
      await expect(page.getByRole("table").getByRole("button", { name: /Calculus from phone/ })).toBeVisible();
      return;
    }
    await page.keyboard.press("Escape");
    await expect(page.getByRole("table").getByRole("button", { name: /Calculus/ })).toContainText("IB-202");
    if (!enabled) {
      const before = { settingsReads, revisions };
      await page.getByRole("button", { name: "Refresh", exact: true }).click();
      await expect.poll(() => settingsReads).toBeGreaterThan(before.settingsReads);
      await page.evaluate(() => window.tigerDuck.requestTigerSync(true));
      expect(revisions).toBe(before.revisions);
      expect(JSON.stringify(uploads)).not.toContain(number);
      expect(await page.evaluate(() => window.tigerDuck.deletesUnsyncedData())).toBe(true);
      return;
    }
    await expect.poll(() => uploads).toContainEqual({
      courses: [expect.objectContaining({ semester, course_no: number, course_name: "Calculus",
        schedule_json: { "2": ["3"] }, classroom_map: { "2-3": "IB-202" }, instructors: ["John Wang"], credits: 3 })],
      adds: [{ course_key: key, age_ms: expect.any(Number) }],
    });
    if (rejectAdd) {
      expect(await page.evaluate(() => window.tigerDuck.deletesUnsyncedData())).toBe(true);
      revision++;
      rejectAdd = false;
      await page.getByRole("button", { name: "Refresh", exact: true }).click();
      await expect.poll(() => serverCourses.length).toBe(1);
      await expect(page.getByRole("table").getByRole("button", { name: /Calculus/ })).toBeVisible();
      await expect.poll(() => page.evaluate(() => window.tigerDuck.deletesUnsyncedData())).toBe(false);
      return;
    }
    if (scenario === "follow remote deletion") {
      serverCourses = [];
      revision++;
      await page.getByRole("button", { name: "Refresh", exact: true }).click();
      await expect(page.getByRole("table").getByRole("button", { name: /Calculus/ })).toHaveCount(0);
      return;
    }
    await desktop.close();
    await withDesktop(async other => {
      const next = await other.firstWindow();
      await signIn(next);
      await expect(next.getByRole("table").getByRole("button", { name: /Calculus/ })).toContainText("IB-202");
      await expect(next.getByRole("table").getByRole("button", { name: /Calculus/ })).toContainText("John Wang");
      await expect(next.getByText("123-2 · 2 courses · 5.5 credits", { exact: true })).toBeVisible();
    }, testInfo, { ...desktopOptions, profileName: "second-device" });
  });
}

for (const enabled of [true, false]) {
  test(`deleting a current course persists with Class table ${enabled ? "on" : "off"}`, async ({
    page, desktop, schoolHandler, backendHandler,
  }) => {
    schoolHandler.respond = fakeTimetable("Geometry", { extraCourses: [
      { courseNo: "CS3456789", courseName: "Logic", node: "T1", room: "IB-102" },
    ] });
    const deletes: string[] = [];
    let revisions = 0;
    let settingsReads = 0;
    let classTableSync = true;
    backendHandler.respond = withFakeTigerDuckLogin(async (req, res) => {
      const url = new URL(req.url!, "http://localhost");
      const reply = (value: unknown) => res.writeHead(200).end(JSON.stringify(value));
      if (req.method === "DELETE") {
        deletes.push(decodeURIComponent(url.pathname) + url.search);
        return res.writeHead(204).end();
      }
      if (url.pathname.endsWith("/preferences")) {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk);
        classTableSync = JSON.parse(Buffer.concat(chunks).toString()).sync_courses;
      }
      if (url.pathname.endsWith("/revision")) {
        revisions++;
        return reply({ revision: 1 });
      }
      if (url.pathname === "/v4/settings/schedule_display") {
        if (req.method === "GET") settingsReads++;
        return reply({ revision: 1, document: {} });
      }
      if (url.pathname.endsWith("/full")) return reply({ current_revision: 1, courses: [], course_overrides: [],
        assignments: [], assignment_overrides: [] });
      return reply({});
    });
    await signIn(page);
    if (!enabled) {
      const settings = await openSettings(desktop, page, "tigersync");
      await settings.getByRole("switch", { name: "Class table" }).click();
      await expect.poll(() => classTableSync).toBe(false);
      await settings.close();
    }
    const course = page.getByRole("button", { name: /^Geometry/ });
    await course.first().click({ button: "right" });
    await page.getByRole("menuitem", { name: "Delete", exact: true }).click({ timeout: 5000 });
    await expect(course).toHaveCount(0);
    await page.reload();
    await openClassTable(page);
    await expect(page.getByRole("button", { name: /^Logic/ })).toBeVisible();
    const before = { settingsReads, revisions };
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    if (enabled) await expect.poll(() => revisions).toBeGreaterThan(before.revisions);
    else {
      await expect.poll(() => settingsReads).toBeGreaterThan(before.settingsReads);
      await page.evaluate(() => window.tigerDuck.requestTigerSync(true));
      expect(revisions).toBe(before.revisions);
    }
    await expect(course).toHaveCount(0);
    if (enabled) {
      await expect.poll(() => deletes).toEqual([expect.stringMatching(
        new RegExp(`^/v4/sync/courses/client:${semester}:${courseNo}\\?age_ms=\\d+&kind=hide$`))]);
    } else {
      expect(deletes).toEqual([]);
      const settings = await signOutInSettings(desktop, page);
      const alert = settings.getByRole("alertdialog", { name: "Sign out", exact: true });
      await expect(alert).toHaveAccessibleDescription("Data not synced with TigerSync will be deleted.");
      await alert.getByRole("button", { name: "Cancel" }).click();
      await expect(settings.getByText("Signed in to NTUST SSO", { exact: true })).toBeVisible();
      await expect(course).toHaveCount(0);
    }
  });
}


test("deleting a course with a pending ignore preserves other overrides across saves and relaunch", async ({
  desktopOptions, schoolHandler,
}, testInfo) => {
  schoolHandler.respond = fakeTimetable("Geometry", { extraCourses: [
    { courseNo: "CS3456789", courseName: "Logic", node: "T1", room: "IB-102" },
    { courseNo: "CS4567890", courseName: "Algebra", node: "W1", room: "IB-103" },
  ] });
  const options = { ...desktopOptions, testKeystore: "available" as const };
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await signIn(page);
    await expect(page.getByRole("button", { name: /^Logic/ })).toBeVisible();
    await page.evaluate(async ({ semester, courseNo }) => {
      const api = window.tigerDuck;
      await api.saveCourseOverride(semester, "CS3456789", { name: "My Logic", color: "#da5514" });
      await api.saveCourseOverride(semester, courseNo, { ignoreAssignments: true });
      await api.deleteCourse(semester, courseNo);
      await api.saveCourseOverride(semester, "CS4567890", { name: "My Algebra" });
    }, { semester, courseNo });
  }, testInfo, options);
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await openClassTable(page);
    await expect(page.getByRole("button", { name: /^My Logic/ })).toHaveCSS("border-inline-start-color", "rgb(218, 85, 20)");
  }, testInfo, options);
});
for (const scenario of ["old pending add age", "confirmed legacy hide", "unconfirmed legacy hide",
  "ambiguous legacy hide after readd", "acknowledged hide after readd", "pending hide after readd", "local-only hide after readd",
  "older hide after names sync", "newer hide after names sync", "legacy mixed sync history"]) {
  test(`older manual course profile preserves ${scenario}`, async ({
    desktopOptions, schoolHandler, backendHandler,
  }, testInfo) => {
    schoolHandler.respond = fakeTimetable("School course");
    const old = new Date(Date.now() - 24 * 60 * 60_000).toISOString();
    const key = `client:${semester}:${courseNo}`;
    const ageTest = scenario === "old pending add age";
    const namesFirst = scenario.endsWith("after names sync");
    const newer = scenario === "newer hide after names sync";
    const mixedHistory = scenario === "legacy mixed sync history";
    const restored = scenario === "acknowledged hide after readd";
    const readded = mixedHistory || namesFirst || ["ambiguous legacy hide after readd", "acknowledged hide after readd", "pending hide after readd",
      "local-only hide after readd"].includes(scenario);
    const progress = desktopProfilePath(testInfo, "feature-cache/personal/tigersync/courses.json");
    const path = desktopProfilePath(testInfo, "feature-cache/personal/timetable/manually-added.json");
    await mkdir(dirname(path), { recursive: true });
    const legacyFixture = scenario === "confirmed legacy hide" || scenario === "ambiguous legacy hide after readd";
    if (legacyFixture) {
      const fixture = join(__dirname, "fixtures/legacy-course-hide");
      await mkdir(dirname(progress), { recursive: true });
      await copyFile(join(fixture, "manually-added.json"), path);
      await copyFile(join(fixture, "courses.json"), progress);
    } else {
      await writeFile(path, JSON.stringify({ lastUpdatedAt: newer ? new Date().toISOString() : old, data: {
        owner: createHash("sha256").update(fakeStudentId).digest("hex"),
        terms: ageTest ? { [semester]: ["AC1013711", "AC1013712"].map(number =>
          ({ courseNo: number, schoolName: number, meetings: [] })) } : {},
        hidden: { [semester]: { [courseNo]: { kind: "hide",
          pendingAt: scenario === "pending hide after readd" ? old : undefined,
          acknowledged: restored ? true : scenario === "local-only hide after readd" ? false : undefined } } },
      } }));
    }
    if (readded && !legacyFixture) {
      await mkdir(dirname(progress), { recursive: true });
      const data = {
        owner: createHash("sha256").update(fakeStudentId).digest("hex"),
        revision: 1, courseIgnoresRead: true, manualDeletesReconciled: true,
        synced: mixedHistory || namesFirst ? ["sync_courses", "sync_course_names"] : ["sync_courses"],
        terms: { [semester]: { courses: [], hidden: [courseNo], dropped: {} } },
      };
      await writeFile(progress, JSON.stringify({ lastUpdatedAt: new Date(Date.parse(old) + 1000).toISOString(), data }));
    }
    if (namesFirst) {
      await writeFile(desktopProfilePath(testInfo, "feature-cache/personal/tigersync/preferences.json"),
        JSON.stringify({ lastUpdatedAt: old, data: { owner: createHash("sha256").update(fakeStudentId).digest("hex"),
          value: { cloud_sync_enabled: true, sync_courses: false, sync_course_names: true,
            sync_course_colors: false, sync_assignments: false }, reenabled: [] } }));
    }
    const ages: number[] = [];
    let pulls = 0;
    backendHandler.respond = withFakeTigerDuckLogin(async (request, response) => {
      const path = new URL(request.url!, "http://localhost").pathname;
      const reply = (body: unknown) => response.writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify(body));
      if (path.startsWith("/v4/course-catalog/")) return reply({ courses: [
        { Semester: semester, CourseNo: "CS5550001", CourseName: "Lab", Node: "M2" },
      ] });
      if (path === "/v4/sync/full") {
        pulls++;
        return reply({ current_revision: readded ? 2 : 1, courses: readded
          ? [{ course_key: key, course_name: "School course", schedule_json: { "1": ["1"] } }] : [], course_overrides: [],
          course_tombstones: scenario === "unconfirmed legacy hide" || readded ? [] : [{ course_key: key, kind: "hide" }],
          assignments: [], assignment_overrides: [] });
      }
      if (path === "/v4/sync") return reply({ returned_until_revision: 2, has_more: false,
        changes: [{ entity_type: "course", operation: "upsert" }] });
      if (path === "/v4/sync/revision") return reply({ revision: readded ? 2 : 1 });
      if (path === "/v4/sync/courses/upload") {
        const chunks: Buffer[] = [];
        for await (const chunk of request) chunks.push(chunk);
        const { adds = [] } = JSON.parse(Buffer.concat(chunks).toString());
        for (const add of adds) ages.push(add.age_ms);
        return reply({ adds: adds.map((add: { course_key: string }) => ({ ...add, applied: true })) });
      }
      return response.writeHead(404).end();
    });
    await withDesktop(async app => {
      const page = await app.firstWindow();
      await signIn(page);
      if (namesFirst) {
        // The previous version already ran a names-only pass. This version keeps both fields paused.
        await expect(page.evaluate(() => window.tigerDuck.getTigerSyncPreferences()))
          .resolves.toMatchObject({ sync_courses: false, sync_course_names: false, sync_course_colors: false });
        await page.evaluate(async ({ semester, editManual }) => {
          const api = window.tigerDuck;
          if (editManual) {
            await api.getCourseCatalog(semester);
            await api.setCatalogCourseAdded(semester, "CS5550001", true);
            await api.setCatalogCourseAdded(semester, "CS5550001", false);
          }
          await api.setTigerSyncPreferences({ sync_courses: true });
        }, { semester, editManual: !newer });
        await expect.poll(async () => JSON.parse(await readFile(progress, "utf8")).data.terms[semester].courses)
          .toHaveLength(1);
      }
      await expect.poll(() => pulls).toBeGreaterThan(0);
      if (ageTest) {
        await expect.poll(() => ages.length).toBe(2);
        expect(Math.min(...ages)).toBeGreaterThanOrEqual(24 * 60 * 60_000);
      } else {
        if (scenario === "confirmed legacy hide") {
          await expect.poll(async () => JSON.parse(await readFile(path, "utf8")).data.hidden[semester][courseNo])
            .toEqual({ kind: "hide", acknowledged: true });
        }
        if (readded) {
          await expect.poll(async () => JSON.parse(await readFile(progress, "utf8")).data.revision).toBe(2);
          const course = page.getByRole("table").getByRole("button", { name: /School course/ }).first();
          if (restored) await expect(course).toBeVisible();
          else await expect(course).toBeHidden();
        }
        await expect.poll(() => page.evaluate(() => window.tigerDuck.deletesUnsyncedData()))
          .toBe(scenario !== "confirmed legacy hide" && !restored);
      }
    }, testInfo, desktopOptions);
  });
}
