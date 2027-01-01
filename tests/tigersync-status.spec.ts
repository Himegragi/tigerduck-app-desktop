import { readFile } from "node:fs/promises";
import { desktopProfilePath, withDesktop } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";
import { openSettings } from "./fixtures/settings";
import { loginScreen, signInToSchool } from "./fixtures/sign-in";
import { fakeEmptyTigerSync } from "./fixtures/tigersync";
import { fakeTimetable } from "./fixtures/timetable";

test.use({ systemLanguages: ["en-US"] });

function statusRow(settings: import("@playwright/test").Page, label: string) {
  return settings.getByRole("region", { name: "TigerSync status" }).getByRole("group", { name: label, exact: true });
}

test("the TigerSync tab shows the device registered and this device's ID", async ({
  desktop, page, schoolHandler, backendHandler,
}, testInfo) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  backendHandler.respond = fakeEmptyTigerSync();
  await expect(await signInToSchool(page)).toHaveCount(0);

  const settings = await openSettings(desktop, page, "tigersync");
  await expect(statusRow(settings, "Device registration")).toContainText("Complete");
  await expect(statusRow(settings, "Recent error")).toHaveCount(0);
  const saved = JSON.parse(await readFile(desktopProfilePath(testInfo, "client-device-id.json"), "utf8")) as { data: string };
  await expect(statusRow(settings, "Device ID")).toContainText(saved.data);
});

test("the TigerSync status shows a failed registration and updates by itself once the server recovers", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  const server: { failure?: number } = { failure: 503 };
  backendHandler.respond = fakeEmptyTigerSync(server);
  await expect(await signInToSchool(page)).toHaveCount(0);

  const settings = await openSettings(desktop, page, "tigersync");
  await expect(statusRow(settings, "Device registration")).toContainText("Not yet done");
  await expect(statusRow(settings, "Recent error")).toContainText("register: TigerSync server returned HTTP 503: fixture_unavailable");

  // The next sync pass reaches the server; the open tab follows without being reopened.
  server.failure = undefined;
  await page.evaluate(() => window.tigerDuck.requestTigerSync());
  await expect(statusRow(settings, "Device registration")).toContainText("Complete");
  await expect(statusRow(settings, "Recent error")).toHaveCount(0);
});

/** A backend that refuses the TigerDuck sign-in until `signInWorks`. */
function refusingSignIn(state: { signInWorks: boolean }): import("node:http").RequestListener {
  const tigerSync = fakeEmptyTigerSync();
  return (request, response) => {
    if (state.signInWorks || request.url !== "/v4/auth/login") return tigerSync(request, response);
    request.resume();
    response.writeHead(503, { "content-type": "application/json" }).end(JSON.stringify({ error: "fixture_unavailable" }));
  };
}

test("a failed sign-in with a saved password is retried by itself, so it does not ask to sign in again", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  backendHandler.respond = refusingSignIn({ signInWorks: false });
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(await signInToSchool(page)).toHaveCount(0);
    const settings = await openSettings(desktop, page, "tigersync");
    await expect(statusRow(settings, "Recent error")).toContainText("register: Auto sign-in failed");
    await expect(statusRow(settings, "Auto sign-in failed")).toHaveCount(0);
  }, testInfo, { ...desktopOptions, testKeystore: "available" });
});

test("without a password vault a failed automatic sign-in offers Sign in again, which opens the sign-in screen", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  const state = { signInWorks: false };
  backendHandler.respond = refusingSignIn(state);
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(await signInToSchool(page)).toHaveCount(0);

    const settings = await openSettings(desktop, page, "tigersync");
    await expect(statusRow(settings, "Device registration")).toContainText("Not yet done");
    const signInAgain = statusRow(settings, "Auto sign-in failed").getByRole("button", { name: "Sign in again", exact: true });
    await expect(statusRow(settings, "Recent error")).toHaveCount(0);
    await signInAgain.click();
    await expect(await loginScreen(settings)).toBeVisible();

    state.signInWorks = true;
    await expect(await signInToSchool(settings)).toHaveCount(0);
    await expect(statusRow(settings, "Device registration")).toContainText("Complete");
    await expect(statusRow(settings, "Auto sign-in failed")).toHaveCount(0);
  }, testInfo, { ...desktopOptions, testKeystore: "unavailable" });
});

test("every TigerSync pass reports its result to the sync status windows hear about", async ({
  page, schoolHandler, backendHandler,
}) => {
  test.slow(); // Over 10 seconds of real time even on an idle computer.
  schoolHandler.respond = fakeTimetable("Software Engineering");
  const server: { failure?: number } = { failure: 500 };
  backendHandler.respond = fakeEmptyTigerSync(server);
  await expect(await signInToSchool(page)).toHaveCount(0);
  await expect.poll(async () => (await page.evaluate(() => window.tigerDuck.getSyncStatus())).services.tigerSync,
    { timeout: 15_000 })
    .toEqual({
      state: "failed", syncing: false, error: "failed", detail: "TigerSync server returned HTTP 500: fixture_unavailable",
    });

  await page.evaluate(() => {
    const heard: unknown[] = [];
    Reflect.set(window, "heardSyncStatus", heard);
    window.tigerDuck.onSyncStatusChanged((status) => heard.push(status.services.tigerSync));
  });
  server.failure = undefined;
  const before = Date.now();
  await page.evaluate(() => window.tigerDuck.requestTigerSync());
  await expect.poll(() => page.evaluate(() => (Reflect.get(window, "heardSyncStatus") as { state: string }[]).at(-1)?.state))
    .toBe("ok");
  const { lastSyncedAt, error, detail } = (await page.evaluate(() => window.tigerDuck.getSyncStatus())).services.tigerSync;
  expect(error).toBeUndefined();
  expect(detail).toBeUndefined();
  expect(Date.parse(lastSyncedAt ?? "")).toBeGreaterThanOrEqual(before - 1_000);
});
