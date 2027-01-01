import type { ElectronApplication, Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { RequestListener } from "node:http";
import { otherBackend } from "./fixtures/backend-endpoint";
import { breakFile } from "./fixtures/broken-files";
import { fakeDeviceBackend } from "./fixtures/devices";
import { desktopProfilePath, withDesktop } from "./fixtures/electron";
import { advanceMainClock, passTimeBeforeTimers } from "./fixtures/main-clock";
import { expect, test } from "./fixtures/network";
import { readUnlessDeleted } from "./fixtures/saved-files";
import { fakePassword, fakeSchoolLogin, fakeStudentId } from "./fixtures/school-login";
import { openSettings, signOutInSettings } from "./fixtures/settings";
import { loginScreen, signInToSchool } from "./fixtures/sign-in";
import { interruptibleBackend, interruptions } from "./fixtures/unreachable-backend";

// Spec #11 stories 17 and 18: a signed-in computer is a passive device in the student's list, and
// signing out takes it off again. Like the Mac app, the sign-out does not wait for that, the next
// sign-in does, and a removal that did not land is tried again at the next launch.

test.use({ systemLanguages: ["zh-TW"] });

const otherStudentId = "OTHER-STUDENT";
const minute = 60_000;
const startsAt = Date.parse("2027-03-01T09:00:00+08:00");
const windows = process.platform === "win32";

type Options = NonNullable<Parameters<typeof withDesktop>[2]>;

function setUp(
  handlers: { backendHandler: { respond: RequestListener }; schoolHandler: { respond: RequestListener } },
  desktopOptions: Options,
) {
  const backend = fakeDeviceBackend();
  handlers.backendHandler.respond = backend.respond;
  handlers.schoolHandler.respond = fakeSchoolLogin({ studentIds: [fakeStudentId, otherStudentId] });
  return { backend, options: { ...desktopOptions, testKeystore: "available" as const } };
}

type Backend = ReturnType<typeof fakeDeviceBackend>;

async function signIn(desktop: ElectronApplication, studentId = fakeStudentId) {
  const page = await desktop.firstWindow();
  await expect(await signInToSchool(page, { studentId })).toHaveCount(0, { timeout: 15_000 });
  return page;
}

async function signOut(desktop: ElectronApplication, page: Page) {
  await signOutInSettings(desktop, page);
  await expect(await loginScreen(page)).toBeVisible({ timeout: 15_000 });
}

const device = (page: Page) => page.evaluate(async () => (await window.tigerDuck.getSyncStatus()).device);
const tigerSyncState = (page: Page) =>
  page.evaluate(async () => (await window.tigerDuck.getSyncStatus()).services.tigerSync.state);
const syncNow = (page: Page) => page.evaluate(() => window.tigerDuck.requestTigerSync(true));
const removals = (backend: Backend) => backend.calls.filter((call) => call.startsWith("DELETE"));
const refreshes = (backend: Backend) => backend.calls.filter((call) => call.includes("/auth/refresh"));
const logins = (backend: Backend) => backend.calls.filter((call) => call.includes("/auth/login"));
const exists = (path: string) => stat(path).then(() => true, () => false);

/** Types the password again for a student already signed in. */
const signInAgain = (page: Page, studentId = fakeStudentId) => page.evaluate(([id, password]) =>
  window.tigerDuck.signInToSchool(id, password, true), [studentId, fakePassword] as const);

/** No request of the app gives up by itself, so an answer a test holds back is waited for on a slow machine too. */
const waitForEveryAnswer = (desktop: ElectronApplication) => desktop.evaluate(() => {
  AbortSignal.timeout = () => new AbortController().signal;
});

/** Signs out while the backend cannot be reached, and lets the removal fail before it comes back. */
async function signOutWhileDown(desktop: ElectronApplication, page: Page, backend: Backend) {
  backend.down = true;
  const before = backend.turnedAway;
  await signOut(desktop, page);
  await expect.poll(() => backend.turnedAway).toBeGreaterThan(before);
  await delay(300);
  backend.down = false;
}

/** Ends the student's session as another device would, and waits for the sign-in screen. */
async function endElsewhere(page: Page, backend: Backend) {
  backend.endSessions(fakeStudentId);
  const login = await loginScreen(page);
  // A request may join a sync that TigerDuck answered before the session ended.
  await expect.poll(async () => {
    void syncNow(page).catch(() => {});
    return login.isVisible();
  }, { timeout: 15_000 }).toBe(true);
}

function statusRow(settings: Page, label: string) {
  return settings.getByRole("region", { name: "TigerSync 狀態" }).getByRole("group", { name: label, exact: true });
}

/** The signed-out sessions still waiting for their device to be removed. */
async function waitingRemovals(profile: string) {
  const directory = join(profile, "departing-sessions");
  const names = await readdir(directory).catch(() => [] as string[]);
  const saved = await Promise.all(names.map((name) => readUnlessDeleted(join(directory, name))));
  return saved.filter((session) => session !== undefined);
}

/** The system version in the words the student knows, read without the app's help. */
function osVersion() {
  if (!windows) return execFileSync("sh", ["-c", '. /etc/os-release; echo "$NAME $VERSION_ID"'], { encoding: "utf8" }).trim();
  const [, build] = /\d+\.\d+\.(\d+)/.exec(execFileSync("cmd", ["/c", "ver"], { encoding: "utf8" })) ?? [];
  return `${Number(build) < 22_000 ? 10 : 11} (${build})`;
}

test("a sign-in registers this computer as a passive device, and a restart registers the same one", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  test.slow(); // Two launches.
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  let deviceId = "";
  const registration = () => ({
    client_device_id: deviceId,
    platform: windows ? "windows" : "linux",
    app_version: "1.0.0",
    os_version: osVersion(),
    locale: "zh-TW",
    cloud_sync_enabled: true,
  });

  await withDesktop(async (desktop) => {
    const page = await signIn(desktop);
    await expect.poll(async () => (await device(page)).registered).toBe(true);
    ({ deviceId } = await device(page));
    // Exactly these fields: no push token, no device class and no computer name.
    expect(backend.registrations).toEqual([registration()]);
    // Later syncs do not repeat it.
    await syncNow(page);
    expect(backend.registrations).toHaveLength(1);
  }, testInfo, options);

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect.poll(async () => (await device(page)).registered).toBe(true);
    expect(backend.registrations).toEqual([registration(), registration()]);
    expect([...backend.devices]).toEqual([`${fakeStudentId} ${deviceId}`]);
  }, testInfo, options);
});

test("a refused registration leaves the app syncing and is tried again at the next sync", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  backend.refuseRegistration = { status: 422, error: "invalid_request" };
  await withDesktop(async (desktop) => {
    const page = await signIn(desktop);
    await expect.poll(() => tigerSyncState(page)).toBe("ok");
    const settings = await openSettings(desktop, page, "tigersync");
    await expect(statusRow(settings, "裝置註冊")).toContainText("尚未完成");
    await expect(statusRow(settings, "最近錯誤")).toContainText("register: TigerSync server returned HTTP 422: invalid_request");

    const tried = backend.registrations.length;
    await syncNow(page);
    expect(backend.registrations.length).toBeGreaterThan(tried);
    expect(await tigerSyncState(page)).toBe("ok");
    expect((await device(page)).registered).toBe(false);

    backend.refuseRegistration = undefined;
    await syncNow(page);
    await expect(statusRow(settings, "裝置註冊")).toContainText("完成");
    await expect(statusRow(settings, "最近錯誤")).toHaveCount(0);
    const settled = backend.registrations.length;
    await syncNow(page);
    expect(backend.registrations).toHaveLength(settled);
  }, testInfo, options);
});

test("turning TigerSync off does not show a refused registration as complete", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  backend.refuseRegistration = { status: 422, error: "invalid_request" };
  await withDesktop(async (desktop) => {
    const page = await signIn(desktop);
    await expect.poll(() => tigerSyncState(page)).toBe("ok");
    const refused = { registered: false, error: "register: TigerSync server returned HTTP 422: invalid_request" };
    expect(await device(page)).toMatchObject(refused);
    expect(await page.evaluate(() => window.tigerDuck.confirmTigerSyncOff("tigerSync")))
      .toMatchObject({ cloud_sync_enabled: false });
    expect(await device(page)).toMatchObject(refused);
  }, testInfo, options);
});

test("turning TigerSync off clears the error of an earlier refused switch change", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  backend.refusePreferences = { status: 500, error: "internal_error" };
  await withDesktop(async (desktop) => {
    const page = await signIn(desktop);
    await expect.poll(async () => (await device(page)).error).toContain("HTTP 500");
    backend.refusePreferences = undefined;
    await page.evaluate(() => window.tigerDuck.confirmTigerSyncOff("tigerSync"));
    const { registered, error } = await device(page);
    expect({ registered, error }).toEqual({ registered: true, error: undefined });
  }, testInfo, options);
});

test("an automatic new sign-in to TigerDuck registers the device again", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  await withDesktop(async (desktop) => {
    const page = await signIn(desktop);
    await expect.poll(() => backend.registrations.length).toBe(1);
    backend.refuseRefresh = { status: 401, error: "refresh_token_expired" };
    await advanceMainClock(desktop, 120 * minute);
    await expect.poll(() => refreshes(backend).length).toBe(1);
    await syncNow(page);
    await expect.poll(() => backend.registrations.length).toBe(2);
    expect(backend.calls.filter((call) => call === "POST /v4/auth/login")).toHaveLength(2);
  }, testInfo, { ...options, mainClockStartsAt: startsAt });
});

test("signing out removes this device from the student's list and sends nothing after that", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  test.slow(); // Two launches.
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  await withDesktop(async (desktop) => {
    const page = await signIn(desktop);
    await expect.poll(() => backend.registrations.length).toBe(1);
    expect(backend.devices.size).toBe(1);
    await signOut(desktop, page);
    await expect.poll(() => backend.devices.size).toBe(0);
    expect(backend.calls.slice(2)).toEqual(["DELETE /v4/devices/:id access-1"]);
    await expect.poll(() => waitingRemovals(desktopProfilePath(testInfo))).toEqual([]);
  }, testInfo, options);

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(await loginScreen(page)).toBeVisible();
    await delay(500);
    expect(backend.calls).toHaveLength(3);
  }, testInfo, options);
});

test("a sign-out whose access token is running out renews it to remove the device", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  await withDesktop(async (desktop) => {
    const page = await signIn(desktop);
    await expect.poll(() => backend.registrations.length).toBe(1);
    // One minute of the hour is left.
    await advanceMainClock(desktop, 59 * minute);
    await signOut(desktop, page);
    await expect.poll(() => backend.devices.size).toBe(0);
    expect(backend.calls.slice(2)).toEqual(["POST /v4/auth/refresh refresh-1", "DELETE /v4/devices/:id access-2"]);
  }, testInfo, { ...options, mainClockStartsAt: startsAt });
});

test("a sign-out finishes before its removal is answered, and the next sign-in waits for that answer", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  await withDesktop(async (desktop) => {
    const page = await signIn(desktop);
    await expect.poll(() => backend.registrations.length).toBe(1);
    await waitForEveryAnswer(desktop);
    backend.holdRemoval = true;
    await signOut(desktop, page);
    await expect.poll(() => !!backend.release).toBe(true);
    const login = await signInToSchool(page);
    // The school has accepted the sign-in, so TigerDuck is next. Nothing shows when it is asked.
    await expect.poll(() => exists(desktopProfilePath(testInfo, "school-credentials.json")), { timeout: 15_000 }).toBe(true);
    await delay(500);
    expect(logins(backend)).toHaveLength(1);
    backend.release?.();
    await expect(login).toHaveCount(0, { timeout: 15_000 });
    await expect.poll(() => backend.registrations.length).toBe(2);
    expect(backend.calls.slice(2)).toEqual([
      "DELETE /v4/devices/:id access-1", "POST /v4/auth/login", "POST /v4/devices/register access-2",
    ]);
    expect(backend.devices.size).toBe(1);
  }, testInfo, options);
});

test("quitting before a sign-out's removal is answered leaves it to the next launch", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  test.slow(); // Two launches.
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  await withDesktop(async (desktop) => {
    const page = await signIn(desktop);
    await expect.poll(() => backend.registrations.length).toBe(1);
    await waitForEveryAnswer(desktop);
    backend.holdRemoval = true;
    await signOut(desktop, page);
    await expect.poll(() => !!backend.release).toBe(true);
    expect(await exists(desktopProfilePath(testInfo, "tigerduck-session.json"))).toBe(false);
  }, testInfo, options);
  expect(backend.devices.size).toBe(1);

  await withDesktop(async (desktop) => {
    await expect(await loginScreen(await desktop.firstWindow())).toBeVisible();
    await expect.poll(() => backend.devices.size).toBe(0);
    expect(backend.calls.slice(3)).toEqual(["POST /v4/auth/refresh refresh-1", "DELETE /v4/devices/:id access-2"]);
  }, testInfo, options);
});

test("a sign-out after a repeated sign-in that TigerDuck could not take still removes the device", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  await withDesktop(async (desktop) => {
    const page = await signIn(desktop);
    await expect.poll(() => backend.registrations.length).toBe(1);
    backend.refuseLogin = { status: 503, error: "moodle_unreachable" };
    expect(await signInAgain(page)).toMatchObject({ ok: true, backendError: "moodle-unreachable" });
    expect(logins(backend)).toHaveLength(2);
    // The session from before carries on, as nothing replaced it.
    await syncNow(page);
    expect.soft(await tigerSyncState(page)).toBe("ok");
    await signOut(desktop, page);
    await expect.poll(() => backend.devices.size).toBe(0);
    expect(removals(backend)).toEqual(["DELETE /v4/devices/:id access-1"]);
  }, testInfo, options);
});

for (const { name, loss } of [
  { name: "a dropped connection", loss: "drop" },
  { name: "a gateway", loss: { status: 504, error: "gateway_timeout" } },
] as const) {
  test(`a repeated sign-in whose answer is lost to ${name} signs in again later instead of signing out`, async ({
    desktopOptions, backendHandler, schoolHandler,
  }, testInfo) => {
    const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
    await withDesktop(async (desktop) => {
      const page = await signIn(desktop);
      await expect.poll(() => backend.registrations.length).toBe(1);
      // TigerDuck ends the session from before, and the app never hears of the one that replaced it.
      backend.loseLogin = loss;
      expect(await signInAgain(page)).toMatchObject({ ok: true, backendError: "backend-unavailable" });
      backend.loseLogin = undefined;
      await syncNow(page);
      await expect.poll(() => refreshes(backend)).toEqual(["POST /v4/auth/refresh refresh-1"]);
      await advanceMainClock(desktop, 6 * minute);
      await expect.poll(async () => {
        await syncNow(page);
        return logins(backend).length;
      }).toBe(3);
      await expect.poll(() => tigerSyncState(page)).toBe("ok");
      expect(await page.evaluate(() => window.tigerDuck.getSchoolStudentId())).toBe(fakeStudentId);
    }, testInfo, { ...options, mainClockStartsAt: startsAt });
  });
}

test("a session that ran out is not renewed while TigerDuck may still be working on a repeated sign-in", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  await withDesktop(async (desktop) => {
    const page = await signIn(desktop);
    await expect.poll(() => backend.registrations.length).toBe(1);
    await passTimeBeforeTimers(desktop, 61 * minute);
    backend.refuseLogin = { status: 504, error: "gateway_timeout" };
    expect(await signInAgain(page)).toMatchObject({ ok: true, backendError: "backend-unavailable" });
    await delay(1_000);
    expect(refreshes(backend)).toEqual([]);
  }, testInfo, { ...options, mainClockStartsAt: startsAt });
});

test("a repeated sign-in that never reached TigerDuck leaves the session from before in use", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  await using address = await interruptibleBackend(backend.respond);
  await withDesktop(async (desktop) => {
    const page = await signIn(desktop);
    await expect.poll(() => backend.registrations.length).toBe(1);
    await address.interrupt("nothing listening");
    expect(await signInAgain(page)).toMatchObject({ ok: true, backendError: "backend-unavailable" });
    await address.interrupt(undefined);
    // The first request may join a sync that already met the interruption.
    await expect.poll(async () => {
      await syncNow(page);
      return tigerSyncState(page);
    }).toBe("ok");
    expect(logins(backend)).toHaveLength(1);
    // Nothing can have replaced that session, so its end is one from elsewhere.
    await endElsewhere(page, backend);
  }, testInfo, {
    ...options, testCertificateAuthority: address.authority,
    testEndpoints: { backend: address.origin, school: options.testEndpoints?.school ?? "" },
  });
});

test("a repeated sign-in answered with another server error leaves the session from before in use", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  await withDesktop(async (desktop) => {
    const page = await signIn(desktop);
    await expect.poll(() => backend.registrations.length).toBe(1);
    // A gateway may say this after the backend has accepted the sign-in. Here the backend never saw it.
    backend.refuseLogin = { status: 504, error: "gateway_timeout" };
    expect(await signInAgain(page)).toMatchObject({ ok: true, backendError: "backend-unavailable" });
    await syncNow(page);
    await expect.poll(() => tigerSyncState(page)).toBe("ok");
    expect(logins(backend)).toHaveLength(2);

    // A renewal shows that this session was not replaced, so its end is one from elsewhere again.
    await advanceMainClock(desktop, 61 * minute);
    await expect.poll(async () => {
      await syncNow(page);
      return refreshes(backend).length;
    }).toBe(1);
    await endElsewhere(page, backend);
  }, testInfo, { ...options, mainClockStartsAt: startsAt });
});

for (const { refusal, backendError } of [
  { refusal: { status: 503, error: "moodle_unreachable" }, backendError: "moodle-unreachable" },
  { refusal: { status: 429, error: "rate_limited" }, backendError: "backend-unavailable" },
]) {
  test(`a session ended elsewhere after a repeated sign-in refused with ${refusal.error} still signs the student out`, async ({
    desktopOptions, backendHandler, schoolHandler,
  }, testInfo) => {
    const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
    await withDesktop(async (desktop) => {
      const page = await signIn(desktop);
      await expect.poll(() => backend.registrations.length).toBe(1);
      backend.refuseLogin = refusal;
      expect(await signInAgain(page)).toMatchObject({ ok: true, backendError });
      await endElsewhere(page, backend);
    }, testInfo, options);
  });
}

test("quitting before a repeated sign-in is answered leaves the student signed in", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  test.slow(); // Two launches.
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  await withDesktop(async (desktop) => {
    const page = await signIn(desktop);
    await expect.poll(() => backend.registrations.length).toBe(1);
    await waitForEveryAnswer(desktop);
    backend.holdLogin = true;
    void signInAgain(page).catch(() => {});
    await expect.poll(() => !!backend.release).toBe(true);
  }, testInfo, options);
  backend.release?.();

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect.poll(async () => {
      await syncNow(page);
      return backend.registrations.length;
    }, { timeout: 15_000 }).toBe(2);
    expect(logins(backend)).toHaveLength(3);
    expect(refreshes(backend)).toEqual(["POST /v4/auth/refresh refresh-1"]);
    expect(await page.evaluate(() => window.tigerDuck.getSchoolStudentId())).toBe(fakeStudentId);
  }, testInfo, options);
});

test("a sign-out while TigerDuck answers a sign-in removes the device that sign-in added", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  await withDesktop(async (desktop) => {
    const page = await signIn(desktop);
    await expect.poll(() => backend.registrations.length).toBe(1);
    await waitForEveryAnswer(desktop);
    backend.holdLogin = true;
    const again = signInAgain(page);
    await expect.poll(() => !!backend.release).toBe(true);
    const signedOut = page.evaluate(() => window.tigerDuck.signOut());
    await expect.poll(() => page.evaluate(() => window.tigerDuck.getSchoolStudentId())).toBeNull();
    backend.release?.();
    await Promise.all([again, signedOut]);
    await expect.poll(() => backend.devices.size).toBe(0);
    expect(removals(backend)).toEqual(["DELETE /v4/devices/:id access-2"]);
  }, testInfo, options);
});

test("quitting while a sign-out waits for a sign-in to be answered still ends the session here", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  await withDesktop(async (desktop) => {
    const page = await signIn(desktop);
    await expect.poll(() => backend.registrations.length).toBe(1);
    await waitForEveryAnswer(desktop);
    backend.holdLogin = true;
    void signInAgain(page).catch(() => {});
    await expect.poll(() => !!backend.release).toBe(true);
    void page.evaluate(() => window.tigerDuck.signOut()).catch(() => {});
    await expect.poll(() => page.evaluate(() => window.tigerDuck.getSchoolStudentId())).toBeNull();
    setTimeout(() => backend.release?.(), 1_500);
  }, testInfo, options);
  expect(await exists(desktopProfilePath(testInfo, "tigerduck-session.json"))).toBe(false);
  // The removal itself may land before the app is gone or be left to the next launch.
  const waiting = await waitingRemovals(desktopProfilePath(testInfo));
  expect(backend.devices.size === 0 || waiting.length === 1).toBe(true);
});

test("a student TigerDuck could not sign in never uses the session of the one before", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  await withDesktop(async (desktop) => {
    const page = await signIn(desktop);
    await expect.poll(() => backend.registrations.length).toBe(1);
    backend.refuseLogin = { status: 503, error: "moodle_unreachable" };
    expect(await signInAgain(page, otherStudentId)).toMatchObject({ ok: true, backendError: "moodle-unreachable" });
    await syncNow(page);
    expect(backend.calls.slice(2)).toEqual(["DELETE /v4/devices/:id access-1", "POST /v4/auth/login"]);
    expect(await device(page)).toMatchObject({ registered: false, signInFailed: true });
  }, testInfo, options);
});

/** Signs in and then out while the backend cannot be reached. */
async function signOutOffline(backend: Backend, testInfo: Parameters<typeof withDesktop>[1], options: Options) {
  await withDesktop(async (desktop) => {
    const page = await signIn(desktop);
    await expect.poll(() => backend.registrations.length).toBe(1);
    await signOutWhileDown(desktop, page, backend);
    expect(await page.evaluate(() => window.tigerDuck.getSchoolStudentId())).toBeNull();
  }, testInfo, options);
  expect(backend.devices.size).toBe(1);
  backend.calls.length = 0;
}

test("a sign-out without the backend finishes, and the next launch removes the device", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  test.slow(); // Three launches.
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  const profile = desktopProfilePath(testInfo);
  await signOutOffline(backend, testInfo, options);
  const waiting = await waitingRemovals(profile);
  expect(waiting).toHaveLength(1);
  expect(waiting[0]).not.toContain("refresh-1");
  expect(waiting[0]).not.toContain(fakeStudentId);

  await withDesktop(async (desktop) => {
    await expect(await loginScreen(await desktop.firstWindow())).toBeVisible();
    await expect.poll(() => backend.devices.size).toBe(0);
    expect(backend.calls).toEqual(["POST /v4/auth/refresh refresh-1", "DELETE /v4/devices/:id access-2"]);
    await expect.poll(() => waitingRemovals(profile)).toEqual([]);
  }, testInfo, options);

  await withDesktop(async (desktop) => {
    await expect(await loginScreen(await desktop.firstWindow())).toBeVisible();
    await delay(500);
    expect(backend.calls).toHaveLength(2);
  }, testInfo, options);
});

test("a launch that renews the session but cannot remove the device leaves the new token to the next one", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  test.slow(); // Four launches.
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  const profile = desktopProfilePath(testInfo);
  await signOutOffline(backend, testInfo, options);
  const first = ["POST /v4/auth/refresh refresh-1", "DELETE /v4/devices/:id access-2"];
  const second = ["POST /v4/auth/refresh refresh-2", "DELETE /v4/devices/:id access-3"];

  backend.refuseRemoval = { status: 500, error: "internal_error" };
  await withDesktop(async (desktop) => {
    await expect(await loginScreen(await desktop.firstWindow())).toBeVisible();
    await expect.poll(() => backend.calls).toEqual(first);
  }, testInfo, options);
  expect(backend.devices.size).toBe(1);

  backend.refuseRemoval = undefined;
  await withDesktop(async (desktop) => {
    await expect(await loginScreen(await desktop.firstWindow())).toBeVisible();
    await expect.poll(() => backend.calls).toEqual([...first, ...second]);
    await expect.poll(() => waitingRemovals(profile)).toEqual([]);
  }, testInfo, options);
  expect(backend.devices.size).toBe(0);

  await withDesktop(async (desktop) => {
    await expect(await loginScreen(await desktop.firstWindow())).toBeVisible();
    await delay(500);
  }, testInfo, options);
  expect(backend.calls).toEqual([...first, ...second]);
});

test("signing in again after a sign-out without the backend keeps the new sign-in's device", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  test.slow(); // Two launches.
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  await withDesktop(async (desktop) => {
    const page = await signIn(desktop);
    await expect.poll(() => backend.registrations.length).toBe(1);
    await signOutWhileDown(desktop, page, backend);
    await signIn(desktop);
    await expect.poll(() => backend.registrations.length).toBe(2);
  }, testInfo, options);

  await withDesktop(async () => {
    await expect.poll(() => backend.registrations.length).toBe(3);
    await delay(500);
    expect(removals(backend)).toEqual([]);
    expect(backend.devices.size).toBe(1);
  }, testInfo, options);
});

// Two things keep an earlier sign-out from removing the device of a later sign-in: the sign-in forgets
// the removal, and a launch leaves the signed-in student's alone. Each of these takes the other away.

test("a sign-in forgets the removal it replaces, so a launch that lost the session does not send it", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  test.slow(); // Two launches.
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  const profile = desktopProfilePath(testInfo);
  await withDesktop(async (desktop) => {
    const page = await signIn(desktop);
    await expect.poll(() => backend.registrations.length).toBe(1);
    await signOutWhileDown(desktop, page, backend);
    expect(await waitingRemovals(profile)).toHaveLength(1);
    await signIn(desktop);
    await expect.poll(() => backend.registrations.length).toBe(2);
  }, testInfo, options);
  // Without it, the launch cannot tell that the student is signed in to TigerDuck.
  await rm(join(profile, "tigerduck-session.json"));

  await withDesktop(async () => {
    await expect.poll(() => backend.registrations.length === 3 || removals(backend).length > 0).toBe(true);
    await delay(500);
    expect(removals(backend)).toEqual([]);
    expect(refreshes(backend)).toEqual([]);
    expect(backend.devices.size).toBe(1);
  }, testInfo, options);
});

test("a launch leaves alone a removal its signed-in student's sign-in could not forget", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  test.slow(); // Two launches.
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  const profile = desktopProfilePath(testInfo);
  await withDesktop(async (desktop) => {
    const page = await signIn(desktop);
    await expect.poll(() => backend.registrations.length).toBe(1);
    await signOutWhileDown(desktop, page, backend);
    const [file] = await readdir(join(profile, "departing-sessions"));
    await breakFile(desktop, "rm", `departing-sessions/${file}`);
    await signIn(desktop);
    await expect.poll(() => backend.registrations.length).toBe(2);
  }, testInfo, options);
  expect(await waitingRemovals(profile)).toHaveLength(1);

  await withDesktop(async () => {
    await expect.poll(() => backend.registrations.length === 3 || removals(backend).length > 0).toBe(true);
    await delay(500);
    expect(removals(backend)).toEqual([]);
    expect(refreshes(backend)).toEqual([]);
    expect(backend.devices.size).toBe(1);
  }, testInfo, options);
});

// A private address may name another computer on another network, so like Mac
// (AuthTokenManager.isCleartextElsewhere) a token goes there over plain HTTP only while it is in use.
test("a kept session is not sent to a plain HTTP backend the app no longer uses", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  test.slow(); // Three launches.
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  const profile = desktopProfilePath(testInfo);
  await signOutOffline(backend, testInfo, options);
  await using other = await otherBackend();
  await withDesktop(async (desktop) => {
    await expect(await loginScreen(await desktop.firstWindow())).toBeVisible();
    await delay(1_000);
  }, testInfo, { ...options, testEndpoints: { backend: other.origin, school: options.testEndpoints?.school ?? "" } });
  expect(backend.calls).toEqual([]);
  expect(other.paths.filter((path) => path.startsWith("/v4/auth/") || path.startsWith("/v4/devices/"))).toEqual([]);
  expect(await waitingRemovals(profile)).toHaveLength(1);

  await withDesktop(async () => {
    await expect.poll(() => backend.devices.size).toBe(0);
  }, testInfo, options);
});

test("a sign-in waits for the last sign-out's removal, which would take its device away", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  test.slow(); // Two launches.
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  await signOutOffline(backend, testInfo, options);
  backend.holdRemoval = true;
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect.poll(() => !!backend.release).toBe(true);
    const login = await signInToSchool(page);
    // Nothing shows when the sign-in has got as far as TigerDuck.
    await delay(1_500);
    expect(backend.calls).not.toContain("POST /v4/auth/login");
    backend.release?.();
    await expect(login).toHaveCount(0, { timeout: 15_000 });
    await expect.poll(() => backend.registrations.length).toBe(2);
    expect(backend.calls.slice(0, 3))
      .toEqual(["POST /v4/auth/refresh refresh-1", "DELETE /v4/devices/:id access-2", "POST /v4/auth/login"]);
    expect(backend.devices.size).toBe(1);
  }, testInfo, options);
});

// Mac drops the earlier student's removal at this sign-in (DepartingSessionList.forgetClaimedBySignIn).
test("another student's sign-in does not stop the earlier student's device from being removed", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  test.slow(); // Two launches.
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  await withDesktop(async (desktop) => {
    const page = await signIn(desktop);
    await expect.poll(() => backend.registrations.length).toBe(1);
    await signOutWhileDown(desktop, page, backend);
    await signIn(desktop, otherStudentId);
    await expect.poll(() => backend.registrations.length).toBe(2);
    expect(backend.devices.size).toBe(2);
  }, testInfo, options);

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect.poll(() => backend.registrations.length).toBe(3);
    await expect.poll(() => [...backend.devices].map((entry) => entry.split(" ")[0])).toEqual([otherStudentId]);
    await syncNow(page);
    expect(await page.evaluate(() => window.tigerDuck.getSchoolStudentId())).toBe(otherStudentId);
    expect(await tigerSyncState(page)).toBe("ok");
  }, testInfo, options);
});

for (const { answer, landed } of [
  { answer: { status: 404, error: "device_not_found" }, landed: true },
  { answer: { status: 404, error: "not_found" }, landed: false },
  { answer: { status: 500, error: "internal_error" }, landed: false },
]) {
  test(`a removal answered ${answer.status} ${answer.error} is ${landed ? "done" : "tried again at the next launch"}`, async ({
    desktopOptions, backendHandler, schoolHandler,
  }, testInfo) => {
    test.slow(); // Two launches.
    const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
    await withDesktop(async (desktop) => {
      const page = await signIn(desktop);
      await expect.poll(() => backend.registrations.length).toBe(1);
      backend.refuseRemoval = answer;
      await signOut(desktop, page);
      await expect.poll(() => removals(backend).length).toBe(1);
      if (landed) await expect.poll(() => waitingRemovals(desktopProfilePath(testInfo))).toEqual([]);
    }, testInfo, options);
    backend.refuseRemoval = undefined;

    await withDesktop(async (desktop) => {
      await expect(await loginScreen(await desktop.firstWindow())).toBeVisible();
      if (landed) await delay(500);
      else await expect.poll(() => backend.devices.size).toBe(0);
      expect(removals(backend)).toHaveLength(landed ? 1 : 2);
    }, testInfo, options);
  });
}

test("a kept session whose renewal is never answered goes out twice and is then forgotten", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  test.slow(); // Four launches.
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  const profile = desktopProfilePath(testInfo);
  await signOutOffline(backend, testInfo, options);
  backend.dropRefresh = true;
  for (const sent of [1, 2]) {
    await withDesktop(async (desktop) => {
      await expect(await loginScreen(await desktop.firstWindow())).toBeVisible();
      await expect.poll(() => refreshes(backend).length).toBe(sent);
      await delay(300);
    }, testInfo, options);
    expect(await waitingRemovals(profile)).toHaveLength(1);
  }
  await withDesktop(async (desktop) => {
    await expect(await loginScreen(await desktop.firstWindow())).toBeVisible();
    await expect.poll(() => waitingRemovals(profile)).toEqual([]);
  }, testInfo, options);
  expect(refreshes(backend)).toEqual(Array(2).fill("POST /v4/auth/refresh refresh-1"));
  expect(removals(backend)).toEqual([]);
});

for (const interruption of interruptions) {
  test(`launches that meet ${interruption} do not use up a kept session's two sends`, async ({
    desktopOptions, backendHandler, schoolHandler,
  }, testInfo) => {
    test.slow(); // Four launches.
    const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
    await using address = await interruptibleBackend(backend.respond);
    const own = {
      ...options, testCertificateAuthority: address.authority,
      testEndpoints: { backend: address.origin, school: options.testEndpoints?.school ?? "" },
    };
    const profile = desktopProfilePath(testInfo);
    await signOutOffline(backend, testInfo, own);

    await address.interrupt(interruption);
    for (let launch = 0; launch < 2; launch++) {
      const [before] = await waitingRemovals(profile);
      await withDesktop(async (desktop) => {
        await expect(await loginScreen(await desktop.firstWindow())).toBeVisible();
        // The attempt is noted before it is made.
        await expect.poll(async () => (await waitingRemovals(profile))[0]).not.toBe(before);
        await delay(1_000);
      }, testInfo, own);
      expect(await waitingRemovals(profile)).toHaveLength(1);
    }
    expect(backend.calls).toEqual([]);

    await address.interrupt(undefined);
    await withDesktop(async (desktop) => {
      await expect(await loginScreen(await desktop.firstWindow())).toBeVisible();
      await expect.poll(() => backend.devices.size).toBe(0);
      expect(backend.calls).toEqual(["POST /v4/auth/refresh refresh-1", "DELETE /v4/devices/:id access-2"]);
    }, testInfo, own);
  });
}

test("without a password vault a sign-out still removes the device", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  await withDesktop(async (desktop) => {
    const page = await signIn(desktop);
    await expect.poll(() => backend.registrations.length).toBe(1);
    // One minute of the hour is left, so the session is renewed first.
    await advanceMainClock(desktop, 59 * minute);
    await signOut(desktop, page);
    await expect.poll(() => backend.devices.size).toBe(0);
    expect(backend.calls.slice(2)).toEqual(["POST /v4/auth/refresh refresh-1", "DELETE /v4/devices/:id access-2"]);
  }, testInfo, { ...options, testKeystore: "unavailable", mainClockStartsAt: startsAt });
});

test("without a password vault quitting waits for a sign-out's removal, which no later launch could send", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  await withDesktop(async (desktop) => {
    const page = await signIn(desktop);
    await expect.poll(() => backend.registrations.length).toBe(1);
    await waitForEveryAnswer(desktop);
    backend.holdRemoval = true;
    await signOut(desktop, page);
    await expect.poll(() => !!backend.release).toBe(true);
    setTimeout(() => backend.release?.(), 1_500);
  }, testInfo, { ...options, testKeystore: "unavailable" });
  expect(backend.devices.size).toBe(0);
});

test("without a password vault a sign-out leaves no session behind, even when the backend is unreachable", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  await signOutOffline(backend, testInfo, { ...options, testKeystore: "unavailable" });
  expect(await waitingRemovals(desktopProfilePath(testInfo))).toEqual([]);
});
