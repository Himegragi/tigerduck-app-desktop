import type { ElectronApplication, Page } from "@playwright/test";
import { readdir, stat } from "node:fs/promises";
import type { RequestListener, ServerResponse } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { desktopProfilePath, withDesktop } from "./fixtures/electron";
import { advanceMainClock } from "./fixtures/main-clock";
import { expect, test } from "./fixtures/network";
import { fakeSchoolLogin, fakeStudentId, fakeTigerDuckSession } from "./fixtures/school-login";
import { openSettings } from "./fixtures/settings";
import { loginScreen, signInToSchool } from "./fixtures/sign-in";
import { fakeEmptyTigerSync } from "./fixtures/tigersync";

// Spec #11 story 18, an owner decision that differs from Mac: a TigerDuck session ended elsewhere
// returns the desktop to the sign-in screen. No other answer about the session does.

test.use({ systemLanguages: ["en-US"] });

const otherStudentId = "OTHER-STUDENT";
const hour = 3_600_000;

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
    /** How long the access token of the next sign-in lasts, in seconds. */
    expiresIn: 3600,
    /** The answer to a refresh; without one it rotates the pair. `drop` closes the connection. */
    refresh: undefined as Answer | "drop" | undefined,
    /** The answer to every sync request made with the access token of a sign-in. */
    sync: undefined as Answer | undefined,
    /** Holds the next refresh until the test calls it. */
    holdRefresh: false,
    release: undefined as (() => void) | undefined,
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
        return send(response, 200, { ...fakeTigerDuckSession, expires_in: backend.expiresIn });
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
  return { backend, options: { ...desktopOptions, testKeystore: "available" as const } };
}

async function signIn(desktop: ElectronApplication) {
  const page = await desktop.firstWindow();
  await expect(await signInToSchool(page)).toHaveCount(0);
  return page;
}

const studentId = (page: Page) => page.evaluate(() => window.tigerDuck.getSchoolStudentId());
const syncNow = (page: Page) => page.evaluate(() => window.tigerDuck.requestTigerSync(true));
const savedFiles = async (path: string) => readdir(path).catch(() => [] as string[]);

test("a session ended elsewhere, told at a token refresh, signs out in every window and after a restart", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  test.slow(); // Two launches.
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  backend.holdRefresh = true;
  backend.refresh = revoked;
  backend.expiresIn = 3;

  await withDesktop(async (desktop) => {
    const page = await signIn(desktop);
    const settings = await openSettings(desktop, page, "account");
    await expect(settings.getByRole("button", { name: "Sign out", exact: true })).toBeVisible();
    await expect.poll(() => !!backend.release).toBe(true);
    backend.release?.();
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
  }, testInfo, options);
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
    backend.expiresIn = 1;
    backend.refresh = answer;
    await withDesktop(async (desktop) => {
      const page = await signIn(desktop);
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
    backend.expiresIn = 1;
    await withDesktop(async (desktop) => {
      const page = await signIn(desktop);
      await expect.poll(() => !!backend.release).toBe(true);
      // Neither call can finish before the held refresh: the backend session handles one thing at a time.
      await page.evaluate(([id, other]) => {
        const done = other
          ? window.tigerDuck.signInToSchool(id, " fake+密&=% ", true)
          : window.tigerDuck.signOut();
        Reflect.set(window, "takeover", done);
      }, [otherStudentId, next === "another student"] as const);
      await delay(1_000);
      backend.holdRefresh = false;
      backend.expiresIn = 3600;
      backend.release?.();
      await page.evaluate(() => Reflect.get(window, "takeover") as Promise<unknown>);
      await delay(500);
      expect(await studentId(page)).toBe(next === "another student" ? otherStudentId : null);
    }, testInfo, options);
  });
}

test("an unreachable backend does not use up the refresh, so a revocation is still heard afterwards", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await desktop.evaluate(() => {
      const reach = globalThis.fetch;
      globalThis.fetch = (input, init) => {
        if (!Reflect.get(globalThis, "backendDown") || !String(input).includes("/v4/")) return reach(input, init);
        Reflect.set(globalThis, "refused", Number(Reflect.get(globalThis, "refused") ?? 0) + 1);
        return Promise.reject(new TypeError("fetch failed", {
          cause: Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }),
        }));
      };
    });
    await expect(await signInToSchool(page)).toHaveCount(0);
    await expect.poll(() => backend.synced.length).toBeGreaterThan(0);
    await desktop.evaluate(() => { Reflect.set(globalThis, "backendDown", true); });
    // The access token runs out, and several retries find nothing listening.
    for (let tries = 0; tries < 4; tries++) {
      await advanceMainClock(desktop, tries ? 60_000 : 2 * hour);
      await delay(300);
    }
    expect(await desktop.evaluate(() => Reflect.get(globalThis, "refused"))).toBeGreaterThanOrEqual(3);
    backend.refresh = revoked;
    await desktop.evaluate(() => { Reflect.set(globalThis, "backendDown", false); });
    await advanceMainClock(desktop, 60_000);
    await expect(await loginScreen(page)).toBeVisible();
    expect(backend.logins).toBe(1);
  }, testInfo, { ...options, mainClockStartsAt: Date.parse("2027-03-01T09:00:00+08:00") });
});

test("a rotated session that cannot be saved is not presented again after a restart", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  backend.holdRefresh = true;
  backend.expiresIn = 1;
  await withDesktop(async (desktop) => {
    await signIn(desktop);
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
  backend.expiresIn = 3600;
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect.poll(() => backend.logins).toBe(2);
    expect(await studentId(page)).toBe(fakeStudentId);
    expect(backend.refreshes).toEqual([fakeTigerDuckSession.refresh_token]);
  }, testInfo, options);
});
