import type { ElectronApplication, Page } from "@playwright/test";
import { once } from "node:events";
import { copyFile, readdir, stat, writeFile } from "node:fs/promises";
import { createServer, type RequestListener, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { json } from "node:stream/consumers";
import { setTimeout as delay } from "node:timers/promises";
import { breakFile, fileFailures } from "./fixtures/broken-files";
import { desktopProfilePath, withDesktop } from "./fixtures/electron";
import { advanceMainClock } from "./fixtures/main-clock";
import { fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { fakeMoodleCourse } from "./fixtures/moodle-course";
import { expect, test } from "./fixtures/network";
import { fakePassword, fakeSchoolLogin, fakeStudentId, fakeTigerDuckSession } from "./fixtures/school-login";
import { openSettings } from "./fixtures/settings";
import { loginScreen, signInToSchool } from "./fixtures/sign-in";
import { fakeEmptyTigerSync } from "./fixtures/tigersync";

// Spec #11 story 18, an owner decision that differs from Mac: a TigerDuck session ended elsewhere
// returns the desktop to the sign-in screen. No other answer about the session does.

test.use({ systemLanguages: ["en-US"] });

const otherStudentId = "OTHER-STUDENT";
const hour = 3_600_000;
// The main process clock stands still, so an access token runs out only when a test says so, however
// slow the steps before are.
const startsAt = Date.parse("2027-03-01T09:00:00+08:00");
/** Past the hour an access token lasts. */
const expireSession = (desktop: ElectronApplication) => advanceMainClock(desktop, 2 * hour);

interface Answer {
  status: number;
  error: string;
}
const revoked: Answer = { status: 401, error: "session_revoked" };

const send = (response: ServerResponse, status: number, body: unknown) =>
  response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));

/** A TigerDuck backend with nothing synced, whose answers about the session a test chooses. */
function fakeBackend() {
  const tigerSync = fakeEmptyTigerSync();
  const backend = {
    /** The answer to a refresh; without one it rotates the pair. `drop` closes the connection. */
    refresh: undefined as Answer | "drop" | undefined,
    /** The answer to every sync request made with the access token of a sign-in. */
    sync: undefined as Answer | undefined,
    /** Holds the next refresh until the test calls it. */
    holdRefresh: false,
    release: undefined as (() => void) | undefined,
    /** Leaves sign-ins to TigerDuck unanswered. */
    holdLogin: false,
    refreshes: [] as string[],
    logins: 0,
    /** Access tokens of the sync requests that were answered normally. */
    synced: [] as string[],
    respond: (async (request, response) => {
      const { pathname } = new URL(request.url ?? "/", "http://127.0.0.1");
      const chunks: Buffer[] = [];
      if (pathname.startsWith("/v4/auth/")) for await (const chunk of request) chunks.push(chunk);
      if (pathname === "/v4/auth/login") {
        backend.logins += 1;
        if (backend.holdLogin) return;
        return send(response, 200, { ...fakeTigerDuckSession, expires_in: 3600 });
      }
      if (pathname === "/v4/auth/refresh") {
        backend.refreshes.push((JSON.parse(Buffer.concat(chunks).toString()) as { refresh_token: string }).refresh_token);
        if (backend.holdRefresh) await new Promise<void>((resolve) => { backend.release = resolve; });
        const answer = backend.refresh;
        if (answer === "drop") return request.socket.destroy();
        if (answer) return send(response, answer.status, { error: answer.error });
        const count = backend.refreshes.length;
        return send(response, 200, {
          ...fakeTigerDuckSession, access_token: `renewed-access-${count}`, refresh_token: `renewed-refresh-${count}`,
        });
      }
      if (pathname.startsWith("/v4/sync") || pathname.startsWith("/v4/devices")) {
        const token = request.headers.authorization?.replace("Bearer ", "") ?? "";
        if (backend.sync && token === fakeTigerDuckSession.access_token) {
          request.resume();
          return send(response, backend.sync.status, { error: backend.sync.error });
        }
        backend.synced.push(token);
      }
      return tigerSync(request, response);
    }) as RequestListener,
  };
  return backend;
}

type Options = NonNullable<Parameters<typeof withDesktop>[2]>;

function setUp(
  handlers: { backendHandler: { respond: RequestListener }; schoolHandler: { respond: RequestListener } },
  desktopOptions: Options,
) {
  const backend = fakeBackend();
  handlers.backendHandler.respond = backend.respond;
  handlers.schoolHandler.respond = fakeSchoolLogin({ studentIds: [fakeStudentId, otherStudentId] });
  const options = { ...desktopOptions, testKeystore: "available" as const, mainClockStartsAt: startsAt };
  /** A later launch, by when a saved access token has run out. */
  return { backend, options, later: { ...options, mainClockStartsAt: startsAt + 2 * hour } };
}

async function signIn(desktop: ElectronApplication) {
  const page = await desktop.firstWindow();
  // Longer than the default: a launch's first sign-in goes through the school and Moodle before the
  // screen closes, and ran past 5 s on a machine also running another suite.
  await expect(await signInToSchool(page)).toHaveCount(0, { timeout: 15_000 });
  return page;
}

const studentId = (page: Page) => page.evaluate(() => window.tigerDuck.getSchoolStudentId());
const syncNow = (page: Page) => page.evaluate(() => window.tigerDuck.requestTigerSync(true));
const savedFiles = async (path: string) => readdir(path).catch(() => [] as string[]);

test("a session ended elsewhere, told at a token refresh, signs out in every window and after a restart", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  test.slow(); // Two launches.
  const { backend, options, later } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  backend.refresh = revoked;

  await withDesktop(async (desktop) => {
    const page = await signIn(desktop);
    const settings = await openSettings(desktop, page, "account");
    await expect(settings.getByRole("button", { name: "Sign out", exact: true })).toBeVisible();
    await expireSession(desktop);
    await expect(await loginScreen(page)).toBeVisible();
    await expect(settings.getByRole("button", { name: "Sign out", exact: true })).toHaveCount(0);
    expect(await studentId(page)).toBeNull();
    for (const file of ["school-credentials.json", "moodle-token.json", "tigerduck-session.json"]) {
      await expect.poll(() => stat(desktopProfilePath(testInfo, file)).then(() => "kept", () => "deleted")).toBe("deleted");
    }
    expect(await savedFiles(desktopProfilePath(testInfo, "feature-cache", "personal"))).toEqual([]);
    // No automatic sign-in follows.
    await syncNow(page);
    await delay(500);
    expect(backend.logins).toBe(1);
    expect(backend.refreshes).toHaveLength(1);
  }, testInfo, options);

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(await loginScreen(page)).toBeVisible();
    expect(backend.logins).toBe(1);
  }, testInfo, later);
});

test("a session ended elsewhere, told by an ordinary request, signs out", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  await withDesktop(async (desktop) => {
    const page = await signIn(desktop);
    await expect.poll(() => backend.synced.length).toBeGreaterThan(0);
    backend.refresh = revoked;
    backend.sync = revoked;
    await syncNow(page);
    await syncNow(page);
    await expect(await loginScreen(page)).toBeVisible();
    expect(await studentId(page)).toBeNull();
    expect(backend.logins).toBe(1);
    expect(backend.refreshes).toEqual([fakeTigerDuckSession.refresh_token]);
  }, testInfo, options);
});

test("session_revoked for an access token whose refresh token still works stays signed in", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  await withDesktop(async (desktop) => {
    const page = await signIn(desktop);
    await expect.poll(() => backend.synced.length).toBeGreaterThan(0);
    backend.sync = revoked;
    await syncNow(page);
    await expect.poll(async () => {
      await syncNow(page);
      return backend.synced.at(-1);
    }).toBe("renewed-access-1");
    expect(await studentId(page)).toBe(fakeStudentId);
    expect(backend.logins).toBe(1);
  }, testInfo, options);
});

const harmlessRefreshes: [string, Answer | "drop"][] = [
  ["an expired refresh token", { status: 401, error: "refresh_token_expired" }],
  ["a refresh token the backend does not know", { status: 401, error: "invalid_refresh_token" }],
  ["a server error", { status: 503, error: "auth_not_configured" }],
  ["no answer at all", "drop"],
];
for (const [name, answer] of harmlessRefreshes) {
  test(`${name} at a token refresh deletes nothing`, async ({
    desktopOptions, backendHandler, schoolHandler,
  }, testInfo) => {
    const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
    backend.refresh = answer;
    await withDesktop(async (desktop) => {
      const page = await signIn(desktop);
      await expireSession(desktop);
      await expect.poll(() => backend.refreshes.length).toBeGreaterThan(0);
      await syncNow(page);
      await delay(500);
      expect(await studentId(page)).toBe(fakeStudentId);
      await expect(stat(desktopProfilePath(testInfo, "school-credentials.json"))).resolves.toBeDefined();
    }, testInfo, options);
  });
}

for (const answer of [{ status: 401, error: "session_user_mismatch" }, { status: 500, error: "session_revoked" }]) {
  test(`${answer.status} ${answer.error} on an ordinary request deletes nothing`, async ({
    desktopOptions, backendHandler, schoolHandler,
  }, testInfo) => {
    const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
    backend.refresh = revoked;
    await withDesktop(async (desktop) => {
      const page = await signIn(desktop);
      await expect.poll(() => backend.synced.length).toBeGreaterThan(0);
      // The first sync ends before the answers change: a read refused in it is tried again after a second,
      // which never passes on the held clock.
      await syncNow(page);
      backend.sync = answer;
      await syncNow(page);
      await syncNow(page);
      await delay(300);
      expect(await studentId(page)).toBe(fakeStudentId);
      expect(backend.refreshes).toEqual([]);
    }, testInfo, options);
  });
}

for (const next of ["another student", "nobody"] as const) {
  test(`a revoked answer that arrives while ${next} is taking over does not sign the next one out`, async ({
    desktopOptions, backendHandler, schoolHandler,
  }, testInfo) => {
    const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
    backend.holdRefresh = true;
    backend.refresh = revoked;
    await withDesktop(async (desktop) => {
      const page = await signIn(desktop);
      await expireSession(desktop);
      await expect.poll(() => !!backend.release).toBe(true);
      // Neither call can finish before the held refresh: the backend session handles one thing at a time.
      await page.evaluate(([id, other]) => {
        const done = other
          ? window.tigerDuck.signInToSchool(id, " fake+密&=% ", true)
          : window.tigerDuck.signOut();
        Reflect.set(window, "takeover", done);
      }, [otherStudentId, next === "another student"] as const);
      // Either takeover signs the student out first, which removes the saved password and then waits
      // behind the refresh. Nothing shows when it has got there.
      await expect.poll(() => exists(desktopProfilePath(testInfo, "school-credentials.json"))).toBe(false);
      await delay(1_000);
      backend.holdRefresh = false;
      backend.release?.();
      await page.evaluate(() => Reflect.get(window, "takeover") as Promise<unknown>);
      await delay(500);
      expect(await studentId(page)).toBe(next === "another student" ? otherStudentId : null);
    }, testInfo, options);
  });
}

for (const [restoredAnswer, title] of [
  ["healthy", "an unreachable backend resumes syncing when the connection returns"],
  ["revoked", "an unreachable backend does not use up the refresh, so a revocation is still heard afterwards"],
] as const) test(title, async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  const writes: { authorization: string | undefined; document: unknown }[] = [];
  let displayReads = 0;
  if (restoredAnswer === "healthy") {
    // Return the acknowledged document on the next pass at the same revision.
    backendHandler.respond = async (request, response) => {
      if (request.url === "/v4/settings/schedule_display") {
        if (request.method === "PUT") {
          const { document } = await json(request) as { document: unknown };
          writes.push({ authorization: request.headers.authorization, document });
          return send(response, 200, { revision: 1 });
        }
        displayReads++;
        if (writes.length) return send(response, 200, { document: writes.at(-1)?.document, revision: 1 });
      }
      return backend.respond(request, response);
    };
  }
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    // An address nothing listens at any more.
    const closed = createServer();
    await once(closed.listen(0, "127.0.0.1"), "listening");
    const { port } = closed.address() as AddressInfo;
    closed.close();
    await desktop.evaluate((_, nowhere) => {
      const reach = globalThis.fetch;
      globalThis.fetch = (input, init) => {
        if (!Reflect.get(globalThis, "backendDown") || !String(input).includes("/v4/")) return reach(input, init);
        if (String(input).includes("/v4/auth/refresh")) {
          Reflect.set(globalThis, "refused", Number(Reflect.get(globalThis, "refused") ?? 0) + 1);
        }
        return reach(nowhere, init);
      };
    }, `http://127.0.0.1:${port}/`);
    await expect(await signInToSchool(page)).toHaveCount(0);
    await expect.poll(() => backend.synced.length).toBeGreaterThan(0);
    // The first sync ends before the backend goes: a full read that fails in it is tried again after a
    // second, which never passes on the held clock when the clock was moved before the failure.
    await syncNow(page);
    await desktop.evaluate(() => { Reflect.set(globalThis, "backendDown", true); });
    // The access token runs out, and several retries find nothing listening.
    for (let tries = 0; tries < 4; tries++) {
      await advanceMainClock(desktop, tries ? 60_000 : 2 * hour);
      if (tries === 0 && restoredAnswer === "healthy") {
        await page.evaluate(() => window.tigerDuck.setDeviceSetting("alwaysShowAllPeriods", true));
      }
      // The next retry is set only once this one has failed. A sync pass asks for the session, which
      // waits behind the retry; the first call may only join a pass that asked before it.
      await syncNow(page);
      await syncNow(page);
    }
    expect(await desktop.evaluate(() => Reflect.get(globalThis, "refused"))).toBeGreaterThanOrEqual(3);
    expect(await studentId(page)).toBe(fakeStudentId);
    expect(backend.refreshes).toEqual([]);
    expect(backend.logins).toBe(1);
    expect(writes).toEqual([]);

    if (restoredAnswer === "revoked") backend.refresh = revoked;
    await desktop.evaluate(() => { Reflect.set(globalThis, "backendDown", false); });
    await advanceMainClock(desktop, 60_000);
    if (restoredAnswer === "healthy") {
      const syncStatus = () => page.evaluate(async () => (await window.tigerDuck.getSyncStatus()).services.tigerSync);
      const synced = { state: "ok", syncing: false };
      await syncNow(page);
      await expect.poll(() => backend.synced).toContain("renewed-access-1");
      await expect.poll(syncStatus).toMatchObject(synced);
      expect(writes).toMatchObject([{
        authorization: "Bearer renewed-access-1", document: { periods_abc: { value: true } },
      }]);
      const before = displayReads;
      await syncNow(page);
      expect(displayReads).toBeGreaterThan(before);
      expect(await syncStatus()).toMatchObject(synced);
      expect(writes).toHaveLength(1);
      expect(backend.refreshes).toEqual([fakeTigerDuckSession.refresh_token]);
      expect(backend.logins).toBe(1);
      expect(await studentId(page)).toBe(fakeStudentId);
      return;
    }
    await expect(await loginScreen(page)).toBeVisible();
    expect(backend.refreshes).toEqual([fakeTigerDuckSession.refresh_token]);
    expect(backend.logins).toBe(1);

    const syncedBefore = backend.synced.length;
    backend.refresh = undefined;
    await signIn(desktop);
    await expect.poll(() => backend.synced.length).toBeGreaterThan(syncedBefore);
    expect(backend.logins).toBe(2);
    expect(await studentId(page)).toBe(fakeStudentId);
  }, testInfo, options);
});

test("a rotated session that cannot be saved is not presented again after a restart", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  const { backend, options, later } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  backend.holdRefresh = true;
  await withDesktop(async (desktop) => {
    await signIn(desktop);
    await expireSession(desktop);
    await expect.poll(() => !!backend.release).toBe(true);
    // The reservation is saved; from here the session file can no longer be replaced.
    await desktop.evaluate(() => {
      const files = process.getBuiltinModule("node:fs/promises");
      const rename = files.rename;
      files.rename = (from, to) => String(to).endsWith("tigerduck-session.json")
        ? Promise.reject(new Error("disk full")) : rename(from, to);
    });
    backend.holdRefresh = false;
    backend.release?.();
    await expect.poll(() => stat(desktopProfilePath(testInfo, "tigerduck-session.json"))
      .then(() => "kept", () => "deleted")).toBe("deleted");
  }, testInfo, options);
  backend.refresh = revoked;
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect.poll(() => backend.logins).toBe(2);
    expect(await studentId(page)).toBe(fakeStudentId);
    expect(backend.refreshes).toEqual([fakeTigerDuckSession.refresh_token]);
  }, testInfo, later);
});

// The ending must survive the app closing, or a step failing, before the sign-out has finished.

const sessionFile = "tigerduck-session.json";
const recordFile = "pending-sign-out.json";
const accountFiles = ["school-credentials.json", "moodle-token.json", sessionFile];

/** For a wait that spans a launch and its own sign-in to the school, the slowest step here. */
const launchSignIn = { timeout: 15_000 };

/** Waits until a launch has synced, which only a signed-in one does, or shows the sign-in screen. */
async function launchSettled(page: Page, backend: ReturnType<typeof fakeBackend>, syncedBefore: number) {
  const login = await loginScreen(page);
  await expect.poll(async () => backend.synced.length > syncedBefore || await login.isVisible(), launchSignIn).toBe(true);
}

const exists = (path: string) => stat(path).then(() => true, () => false);

/** The school of `setUp`, able to leave password posts unanswered. */
function holdSchoolPosts(schoolHandler: { respond: RequestListener }) {
  const school = schoolHandler.respond;
  const posts = { count: 0, hold: false, held: [] as (() => void)[], release: () => {} };
  posts.release = () => {
    posts.hold = false;
    for (const answer of posts.held.splice(0)) answer();
  };
  schoolHandler.respond = (request, response) => {
    if (request.method !== "POST" || !request.url?.startsWith("/account/login")) return school(request, response);
    posts.count += 1;
    if (posts.hold) posts.held.push(() => school(request, response));
    else school(request, response);
  };
  return posts;
}

const typedSignIn = (page: Page, id: string) => page.evaluate(([id, password]) => {
  Reflect.set(window, "typed", window.tigerDuck.signInToSchool(id, password, true));
}, [id, fakePassword] as const);

/** Lets the refresh held by `holdRefresh` be answered. */
async function releaseRefresh(backend: ReturnType<typeof fakeBackend>) {
  await expect.poll(() => !!backend.release).toBe(true);
  backend.holdRefresh = false;
  backend.release?.();
}

/** The next launch finishes the sign-out: nothing of the account is restored, posted or kept. */
async function signedOutAtNextLaunch(
  testInfo: Parameters<typeof desktopProfilePath>[0], options: Options,
  backend: ReturnType<typeof fakeBackend>, posts: { count: number },
) {
  const before = posts.count;
  const refreshes = backend.refreshes.length;
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(await loginScreen(page)).toBeVisible();
    for (const file of [...accountFiles, recordFile]) {
      await expect.poll(() => exists(desktopProfilePath(testInfo, file)), { message: file }).toBe(false);
    }
    await delay(500);
    expect(await studentId(page)).toBeNull();
    expect(posts.count).toBe(before);
    expect(backend.logins).toBe(1);
    expect(backend.refreshes).toHaveLength(refreshes);
  }, testInfo, options);
}

test("a revocation heard during a slow typed sign-in still signs out after the app quits", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  test.slow(); // Two launches.
  const { backend, options, later } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  const posts = holdSchoolPosts(schoolHandler);
  backend.refresh = revoked;
  await withDesktop(async (desktop) => {
    const page = await signIn(desktop);
    posts.hold = true;
    await typedSignIn(page, fakeStudentId);
    await expect.poll(() => posts.held.length).toBe(1);
    await expireSession(desktop);
    await expect.poll(() => exists(desktopProfilePath(testInfo, sessionFile))).toBe(false);
    // The sign-out waits for the typed sign-in, which the school is not answering.
    expect(await studentId(page)).toBe(fakeStudentId);
  }, testInfo, options);
  // The school never answers the app that quit.
  posts.hold = false;
  posts.held.length = 0;
  await signedOutAtNextLaunch(testInfo, later, backend, posts);
});

test("a clear that fails part way still shows the sign-in screen and is finished at the next launch", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  test.slow(); // Two launches.
  const { backend, options, later } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  const posts = holdSchoolPosts(schoolHandler);
  backend.refresh = revoked;
  await withDesktop(async (desktop) => {
    const page = await signIn(desktop);
    const settings = await openSettings(desktop, page, "account");
    await breakFile(desktop, "rm", "school-credentials.json");
    await expireSession(desktop);
    await expect(await loginScreen(page)).toBeVisible();
    await expect(settings.getByRole("button", { name: "Sign out", exact: true })).toHaveCount(0);
    expect(await exists(desktopProfilePath(testInfo, "school-credentials.json"))).toBe(true);
  }, testInfo, options);
  await signedOutAtNextLaunch(testInfo, later, backend, posts);
});

test("after a clear that failed, another student's sign-in finishes it first", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  backend.refresh = revoked;
  await withDesktop(async (desktop) => {
    const page = await signIn(desktop);
    const left = desktopProfilePath(testInfo, "feature-cache", "personal", "left-behind.json");
    await expect.poll(() => exists(desktopProfilePath(testInfo, "feature-cache", "personal"))).toBe(true);
    await writeFile(left, "earlier student");
    await breakFile(desktop, "rm", "feature-cache/personal", 1);
    await expireSession(desktop);
    await expect(await loginScreen(page)).toBeVisible();
    expect(await exists(left)).toBe(true);
    await expect(await signInToSchool(page, { studentId: otherStudentId })).toHaveCount(0);
    expect(await exists(left)).toBe(false);
    expect(await exists(desktopProfilePath(testInfo, recordFile))).toBe(false);
  }, testInfo, options);
});

test("a session file that cannot be deleted still signs out, and is not used at the next launch", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  test.slow(); // Two launches.
  const { backend, options, later } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  const posts = holdSchoolPosts(schoolHandler);
  backend.refresh = revoked;
  await withDesktop(async (desktop) => {
    const page = await signIn(desktop);
    await breakFile(desktop, "rm", sessionFile);
    await expireSession(desktop);
    await expect(await loginScreen(page)).toBeVisible();
    expect(await studentId(page)).toBeNull();
  }, testInfo, options);
  await signedOutAtNextLaunch(testInfo, later, backend, posts);
});

test("a revocation that cannot be recorded still signs out at once", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  backend.refresh = revoked;
  await withDesktop(async (desktop) => {
    const page = await signIn(desktop);
    await breakFile(desktop, "rename", recordFile);
    await expireSession(desktop);
    await expect(await loginScreen(page)).toBeVisible();
    await expect.poll(() => exists(desktopProfilePath(testInfo, "school-credentials.json"))).toBe(false);
  }, testInfo, options);
});

test("a typed sign-in that replaces the ended session settles the pending sign-out", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  test.slow(); // Two launches.
  const { backend, options, later } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  const posts = holdSchoolPosts(schoolHandler);
  backend.refresh = revoked;
  await withDesktop(async (desktop) => {
    const page = await signIn(desktop);
    posts.hold = true;
    await typedSignIn(page, fakeStudentId);
    await expect.poll(() => posts.held.length).toBe(1);
    await expireSession(desktop);
    await expect.poll(() => exists(desktopProfilePath(testInfo, sessionFile))).toBe(false);
    posts.release();
    expect(await page.evaluate(() => Reflect.get(window, "typed") as Promise<unknown>)).toMatchObject({ ok: true });
    expect(await exists(desktopProfilePath(testInfo, recordFile))).toBe(false);
  }, testInfo, options);
  const before = backend.synced.length;
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await launchSettled(page, backend, before);
    expect(await studentId(page)).toBe(fakeStudentId);
  }, testInfo, later);
});

for (const [whose, record] of [
  ["another student", { studentId: otherStudentId }],
  ["another backend", { studentId: fakeStudentId, backend: "http://127.0.0.1:1/" }],
] as const) {
  test(`a pending sign-out recorded for ${whose} signs nobody out`, async ({
    desktopOptions, backendHandler, schoolHandler,
  }, testInfo) => {
    test.slow(); // Two launches.
    const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
    await withDesktop(async (desktop) => { await signIn(desktop); }, testInfo, options);
    await writeFile(desktopProfilePath(testInfo, recordFile), JSON.stringify({
      // A backend root ends in "/".
      data: { backend: `${options.testEndpoints?.backend}/`, ...record }, lastUpdatedAt: new Date().toISOString(),
    }));
    const before = backend.synced.length;
    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      await launchSettled(page, backend, before);
      expect(await studentId(page)).toBe(fakeStudentId);
      for (const file of accountFiles) expect(await exists(desktopProfilePath(testInfo, file)), file).toBe(true);
    }, testInfo, options);
  });
}

const spentFile = "tigerduck-spent-session.json";

test("a sign-in accepted after a failed clear stays at the next launch, though TigerDuck never answered it", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  test.slow(); // Two launches.
  const { backend, options, later } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  backend.refresh = revoked;
  await withDesktop(async (desktop) => {
    const page = await signIn(desktop);
    await breakFile(desktop, "rm", "feature-cache/personal", 1);
    await expireSession(desktop);
    await expect(await loginScreen(page)).toBeVisible();
    backend.holdLogin = true;
    await typedSignIn(page, fakeStudentId);
    // The school has accepted the sign-in and it is saved; the app quits while TigerDuck is asked.
    await expect.poll(() => backend.logins, launchSignIn).toBe(2);
    expect(await exists(desktopProfilePath(testInfo, recordFile))).toBe(true);
  }, testInfo, options);
  backend.holdLogin = false;
  backend.refresh = undefined;
  const before = backend.synced.length;
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await launchSettled(page, backend, before);
    expect(await studentId(page)).toBe(fakeStudentId);
    expect(await exists(desktopProfilePath(testInfo, "school-credentials.json"))).toBe(true);
  }, testInfo, later);
});

test("a sign-in after an ending whose record cannot be removed stays, and its own ending still signs out", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  test.slow(); // Three launches.
  const { backend, options, later } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  const posts = holdSchoolPosts(schoolHandler);
  backend.refresh = revoked;
  await withDesktop(async (desktop) => {
    const page = await signIn(desktop);
    await breakFile(desktop, "rm", recordFile);
    await expireSession(desktop);
    await expect(await loginScreen(page)).toBeVisible();
    await expect.poll(() => fileFailures(desktop)).toEqual(["rm"]);
    await expect(await signInToSchool(page)).toHaveCount(0, launchSignIn);
    expect(await exists(desktopProfilePath(testInfo, recordFile))).toBe(true);
  }, testInfo, options);
  backend.refresh = undefined;
  const before = backend.synced.length;
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await launchSettled(page, backend, before);
    expect(await studentId(page)).toBe(fakeStudentId);
    expect(await exists(desktopProfilePath(testInfo, "school-credentials.json"))).toBe(true);
    // The new session is ended too, and the app quits with that sign-out unfinished.
    await breakFile(desktop, "rm", "school-credentials.json");
    backend.refresh = revoked;
    await expireSession(desktop);
    await expect(await loginScreen(page)).toBeVisible();
  }, testInfo, later);
  const posted = posts.count;
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(await loginScreen(page)).toBeVisible();
    await expect.poll(() => exists(desktopProfilePath(testInfo, "school-credentials.json"))).toBe(false);
    expect(await studentId(page)).toBeNull();
    expect(posts.count).toBe(posted);
  }, testInfo, { ...later, mainClockStartsAt: startsAt + 4 * hour });
});

test("a session replaced by a sign-in that cannot be saved is not used after a restart", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  test.slow(); // Two launches.
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  await withDesktop(async (desktop) => {
    const page = await signIn(desktop);
    await breakFile(desktop, "rename", sessionFile);
    await typedSignIn(page, fakeStudentId);
    expect(await page.evaluate(() => Reflect.get(window, "typed") as Promise<unknown>)).toMatchObject({ ok: true });
    expect(backend.logins).toBe(2);
    // The mark that the first session may be replaced, and the session that replaced it.
    expect(await fileFailures(desktop)).toEqual(["rename", "rename"]);
    expect(await exists(desktopProfilePath(testInfo, sessionFile))).toBe(false);
  }, testInfo, options);
  await withDesktop(async (desktop) => {
    // This launch signs in to TigerDuck afresh.
    await expect.poll(() => backend.logins, launchSignIn).toBe(3);
    expect(await studentId(await desktop.firstWindow())).toBe(fakeStudentId);
  }, testInfo, options);
});

/** Signs in, then rotates the session while its file can be neither replaced nor, `deletions` times, deleted. */
async function loseRotatedSession(desktop: ElectronApplication, backend: ReturnType<typeof fakeBackend>, deletions: number) {
  backend.holdRefresh = true;
  const page = await signIn(desktop);
  await expireSession(desktop);
  await expect.poll(() => !!backend.release).toBe(true);
  await breakFile(desktop, "rename", sessionFile, 1);
  await breakFile(desktop, "rm", sessionFile, deletions);
  await releaseRefresh(backend);
  await expect.poll(() => fileFailures(desktop)).toEqual(["rename", "rm"]);
  return page;
}

test("signing out deletes the note of a session file it could not delete before", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  await withDesktop(async (desktop) => {
    const page = await loseRotatedSession(desktop, backend, 1);
    await expect.poll(() => exists(desktopProfilePath(testInfo, spentFile))).toBe(true);
    await page.evaluate(() => window.tigerDuck.signOut());
    expect(await exists(desktopProfilePath(testInfo, spentFile))).toBe(false);
  }, testInfo, options);
});

test("a sign-out that cannot delete the session file keeps the note that stops its reuse", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  test.slow(); // Two launches.
  const { backend, options, later } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  await withDesktop(async (desktop) => {
    const page = await loseRotatedSession(desktop, backend, 1_000);
    await expect.poll(() => exists(desktopProfilePath(testInfo, spentFile))).toBe(true);
    await page.evaluate(() => window.tigerDuck.signOut().catch(() => {}));
    expect(await exists(desktopProfilePath(testInfo, spentFile))).toBe(true);
  }, testInfo, options);
  backend.refresh = revoked;
  await withDesktop(async (desktop) => {
    await expect(await loginScreen(await desktop.firstWindow())).toBeVisible();
    await expect.poll(() => exists(desktopProfilePath(testInfo, sessionFile))).toBe(false);
    await expect.poll(() => exists(desktopProfilePath(testInfo, spentFile))).toBe(false);
    // The used token is not sent again. Its unused successor goes out to remove the device, which
    // that sign-out did not get to.
    await expect.poll(() => backend.refreshes).toEqual([fakeTigerDuckSession.refresh_token, "renewed-refresh-1"]);
  }, testInfo, later);
});

test("a rotated session neither saved nor deleted is not presented again after a restart", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  test.slow(); // Two launches.
  const { backend, options, later } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  backend.holdRefresh = true;
  await withDesktop(async (desktop) => {
    await signIn(desktop);
    await expireSession(desktop);
    await expect.poll(() => !!backend.release).toBe(true);
    await breakFile(desktop, "rename", sessionFile);
    await breakFile(desktop, "rm", sessionFile);
    await releaseRefresh(backend);
    // Quitting waits for the writes these failures lead to.
    await expect.poll(() => fileFailures(desktop)).toEqual(["rename", "rm"]);
  }, testInfo, options);
  backend.refresh = revoked;
  const before = backend.synced.length;
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect.poll(() => backend.logins, launchSignIn).toBe(2);
    // The new session is in use; a used token would have been presented before this.
    await expect.poll(() => backend.synced.length).toBeGreaterThan(before);
    expect(await studentId(page)).toBe(fakeStudentId);
    expect(backend.refreshes).toEqual([fakeTigerDuckSession.refresh_token]);
    // The note has done its work.
    expect(await exists(desktopProfilePath(testInfo, spentFile))).toBe(false);
  }, testInfo, later);
});

test("a revoked answer from another backend than the one in use signs nobody out", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  test.slow(); // Two launches.
  const { backend, options, later } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  const posts = holdSchoolPosts(schoolHandler);
  const earlier = fakeBackend();
  await using server = createServer(earlier.respond);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test server address");

  await withDesktop(async (desktop) => { await signIn(desktop); }, testInfo,
    { ...options, testEndpoints: { ...options.testEndpoints!, backend: `http://127.0.0.1:${address.port}` } });
  earlier.refresh = revoked;
  // The school does not answer, so nothing replaces the saved session before its refresh does.
  posts.hold = true;
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect.poll(() => earlier.refreshes.length).toBe(1);
    // The refused session is dropped, and a sign-out would have begun with it.
    await expect.poll(() => exists(desktopProfilePath(testInfo, sessionFile))).toBe(false);
    expect(await studentId(page)).toBe(fakeStudentId);
    expect(await exists(desktopProfilePath(testInfo, "school-credentials.json"))).toBe(true);
    posts.release();
    await expect.poll(() => backend.logins, launchSignIn).toBe(1);
    expect(await studentId(page)).toBe(fakeStudentId);
  }, testInfo, later);
});

test("a revoked answer about another student's saved session signs nobody out", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  test.slow(); // Three launches.
  const { backend, options, later } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  const posts = holdSchoolPosts(schoolHandler);
  const earlierSession = testInfo.outputPath("earlier-session.json");
  await withDesktop(async (desktop) => { await signIn(desktop); }, testInfo, options);
  await copyFile(desktopProfilePath(testInfo, sessionFile), earlierSession);
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect.poll(() => studentId(page)).toBe(fakeStudentId);
    await page.evaluate(() => window.tigerDuck.signOut());
    await expect(await signInToSchool(page, { studentId: otherStudentId })).toHaveCount(0);
  }, testInfo, options);
  // As a session file that survived its student's sign-out would.
  await copyFile(earlierSession, desktopProfilePath(testInfo, sessionFile));
  backend.refresh = revoked;
  posts.hold = true;
  const refreshes = backend.refreshes.length;
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect.poll(() => backend.refreshes.length).toBe(refreshes + 1);
    // The refused session is dropped, and a sign-out would have begun with it.
    await expect.poll(() => exists(desktopProfilePath(testInfo, sessionFile))).toBe(false);
    expect(await studentId(page)).toBe(otherStudentId);
    expect(await exists(desktopProfilePath(testInfo, "school-credentials.json"))).toBe(true);
    posts.release();
  }, testInfo, later);
});

test("an unanswered revocation check is not sent again by the requests that follow it", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  await withDesktop(async (desktop) => {
    const page = await signIn(desktop);
    await expect.poll(() => backend.synced.length).toBeGreaterThan(0);
    backend.refresh = "drop";
    backend.sync = revoked;
    for (let tries = 0; tries < 4; tries++) await syncNow(page);
    await delay(300);
    expect(backend.refreshes).toEqual([fakeTigerDuckSession.refresh_token]);
    expect(await studentId(page)).toBe(fakeStudentId);
  }, testInfo, options);
});

// The saved copies a course page shows before it reads Moodle again.
const moodlePages = ["materials", "grades", "members", "forums", "news", "news-count", "summary", "assignments"] as const;

/** Those of `moodlePages` the app has a saved copy of, for the course of `fakeMoodleCourse`. */
const savedMoodlePages = (page: Page) => page.evaluate(async (names) => {
  const held: string[] = [];
  for (const name of names) {
    const { data } = await window.tigerDuck.getSavedMoodlePage(name, "1142", "CS200001");
    if (data !== undefined) held.push(name);
  }
  return held;
}, moodlePages);

for (const when of ["while the app runs", "at the next launch"] as const) {
  test(`a session ended elsewhere takes every saved Moodle copy, ${when}`, async ({
    desktopOptions, backendHandler, schoolHandler,
  }, testInfo) => {
    test.slow(); // Up to two launches.
    const { backend, options, later } = setUp({ backendHandler, schoolHandler }, desktopOptions);
    schoolHandler.respond = fakeMoodleCourse().respond;
    backendHandler.respond = (request, response) => request.url === "/v4/calendar/semesters"
      ? fakeTeachingTerm(request, response) : backend.respond(request, response);
    const moodle = desktopProfilePath(testInfo, "feature-cache", "personal", "moodle");
    const signedOut = async (page: Page) => {
      await expect(await loginScreen(page)).toBeVisible();
      await expect.poll(() => exists(moodle)).toBe(false);
      expect(await savedFiles(desktopProfilePath(testInfo, "feature-cache", "personal"))).toEqual([]);
      expect(await savedMoodlePages(page)).toEqual([]);
    };

    await withDesktop(async (desktop) => {
      const page = await signIn(desktop);
      await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
      await page.getByRole("button", { name: /^Networks/ }).first().click();
      // Announcements are read when their page is opened.
      await page.getByRole("dialog").getByRole("button", { name: /Announcements/ }).click();
      await expect.poll(() => savedMoodlePages(page), { timeout: 15_000 }).toEqual([...moodlePages]);
      if (when === "at the next launch") {
        // Everything but the account's own clear: the app quits with the sign-out still to finish.
        await breakFile(desktop, "rm", "feature-cache/personal");
        await breakFile(desktop, "rm", ".json");
      }
      backend.refresh = revoked;
      await expireSession(desktop);
      if (when === "while the app runs") await signedOut(page);
      else await expect(await loginScreen(page)).toBeVisible();
    }, testInfo, options);
    if (when === "while the app runs") return;

    expect(await exists(moodle)).toBe(true);
    await withDesktop(async (desktop) => { await signedOut(await desktop.firstWindow()); }, testInfo, later);
  });
}
