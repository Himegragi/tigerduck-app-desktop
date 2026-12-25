import type { ElectronApplication, Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { RequestListener } from "node:http";
import { fakeDeviceBackend } from "./fixtures/devices";
import { desktopProfilePath, withDesktop } from "./fixtures/electron";
import { advanceMainClock } from "./fixtures/main-clock";
import { expect, test } from "./fixtures/network";
import { fakeSchoolLogin, fakeStudentId } from "./fixtures/school-login";
import { openSettings, signOutInSettings } from "./fixtures/settings";
import { loginScreen, signInToSchool } from "./fixtures/sign-in";

// Spec #11 stories 17 and 18: a signed-in computer is a passive device in the student's list, and
// signing out takes it off again. Like the Mac app, a removal that did not land is tried again at
// the next launch.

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

function statusRow(settings: Page, label: string) {
  return settings.getByRole("region", { name: "TigerSync 狀態" }).getByRole("group", { name: label, exact: true });
}

/** The signed-out sessions still waiting for their device to be removed. */
async function waitingRemovals(profile: string) {
  const directory = join(profile, "departing-sessions");
  const names = await readdir(directory).catch(() => [] as string[]);
  return Promise.all(names.map((name) => readFile(join(directory, name), "utf8")));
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
    expect(backend.devices.size).toBe(0);
    expect(backend.calls.slice(2)).toEqual(["DELETE /v4/devices/:id access-1"]);
    expect(await waitingRemovals(desktopProfilePath(testInfo))).toEqual([]);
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
    expect(backend.calls.slice(2)).toEqual(["POST /v4/auth/refresh refresh-1", "DELETE /v4/devices/:id access-2"]);
    expect(backend.devices.size).toBe(0);
  }, testInfo, { ...options, mainClockStartsAt: startsAt });
});

/** Signs in and then out while the backend cannot be reached. */
async function signOutOffline(backend: Backend, testInfo: Parameters<typeof withDesktop>[1], options: Options) {
  await withDesktop(async (desktop) => {
    const page = await signIn(desktop);
    await expect.poll(() => backend.registrations.length).toBe(1);
    backend.down = true;
    await signOut(desktop, page);
    expect(await page.evaluate(() => window.tigerDuck.getSchoolStudentId())).toBeNull();
  }, testInfo, options);
  expect(backend.devices.size).toBe(1);
  backend.down = false;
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

test("signing in again after a sign-out without the backend keeps the new sign-in's device", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  test.slow(); // Two launches.
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  await withDesktop(async (desktop) => {
    const page = await signIn(desktop);
    await expect.poll(() => backend.registrations.length).toBe(1);
    backend.down = true;
    await signOut(desktop, page);
    backend.down = false;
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

test("another student's sign-in does not stop the earlier student's device from being removed", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  test.slow(); // Two launches.
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  await withDesktop(async (desktop) => {
    const page = await signIn(desktop);
    await expect.poll(() => backend.registrations.length).toBe(1);
    backend.down = true;
    await signOut(desktop, page);
    backend.down = false;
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
      expect(removals(backend)).toHaveLength(1);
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

test("without a password vault a sign-out leaves no session behind, even when the backend is unreachable", async ({
  desktopOptions, backendHandler, schoolHandler,
}, testInfo) => {
  const { backend, options } = setUp({ backendHandler, schoolHandler }, desktopOptions);
  await signOutOffline(backend, testInfo, { ...options, testKeystore: "unavailable" });
  expect(await waitingRemovals(desktopProfilePath(testInfo))).toEqual([]);
});
