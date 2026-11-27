import type { RequestListener } from "node:http";
import { readFile } from "node:fs/promises";
import { desktopProfilePath } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";
import { withFakeTigerDuckLogin } from "./fixtures/school-login";
import { openSettings } from "./fixtures/settings";
import { loginScreen, signInToSchool } from "./fixtures/sign-in";
import { fakeTimetable } from "./fixtures/timetable";

test.use({ systemLanguages: ["en-US"] });

/** A TigerSync server that accepts the device and holds no synced data, or answers `failure` while it is set. */
function fakeTigerSync(state: { failure?: number } = {}): RequestListener {
  return withFakeTigerDuckLogin((request, response) => {
    request.resume();
    const json = (value: unknown) => response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(value));
    if (state.failure) {
      return response.writeHead(state.failure, { "content-type": "application/json" })
        .end(JSON.stringify({ error: "fixture_unavailable" }));
    }
    const { pathname } = new URL(request.url ?? "/", "http://127.0.0.1");
    if (pathname.endsWith("/preferences")) return json({});
    if (pathname === "/v4/sync/revision") return json({ revision: 1 });
    if (pathname === "/v4/sync/full") return json({
      current_revision: 1, roster_requests: [], courses: [], course_overrides: [], assignments: [], assignment_overrides: [],
    });
    if (pathname === "/v4/sync/courses/upload") return json({ accepted_keys: [] });
    response.writeHead(404).end();
  });
}

function statusRow(settings: import("@playwright/test").Page, label: string) {
  return settings.getByRole("region", { name: "TigerSync status" }).getByRole("group", { name: label, exact: true });
}

test("the TigerSync tab shows the device registered and this device's ID", async ({
  desktop, page, schoolHandler, backendHandler,
}, testInfo) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  backendHandler.respond = fakeTigerSync();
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
  backendHandler.respond = fakeTigerSync(server);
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

test("a failed automatic sign-in offers Sign in again, which opens the sign-in screen", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  let signInWorks = false;
  const tigerSync = fakeTigerSync();
  backendHandler.respond = (request, response) => {
    if (signInWorks || request.url !== "/v4/auth/login") return tigerSync(request, response);
    request.resume();
    response.writeHead(503, { "content-type": "application/json" }).end(JSON.stringify({ error: "fixture_unavailable" }));
  };
  await expect(await signInToSchool(page)).toHaveCount(0);

  const settings = await openSettings(desktop, page, "tigersync");
  await expect(statusRow(settings, "Device registration")).toContainText("Not yet done");
  const signInAgain = statusRow(settings, "Auto sign-in failed").getByRole("button", { name: "Sign in again", exact: true });
  await expect(statusRow(settings, "Recent error")).toHaveCount(0);
  await signInAgain.click();
  await expect(await loginScreen(settings)).toBeVisible();

  signInWorks = true;
  await expect(await signInToSchool(settings)).toHaveCount(0);
  await expect(statusRow(settings, "Device registration")).toContainText("Complete");
  await expect(statusRow(settings, "Auto sign-in failed")).toHaveCount(0);
});

test("every TigerSync pass reports its result to the sync status windows hear about", async ({
  page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  const server: { failure?: number } = { failure: 500 };
  backendHandler.respond = fakeTigerSync(server);
  await expect(await signInToSchool(page)).toHaveCount(0);
  await expect.poll(async () => (await page.evaluate(() => window.tigerDuck.getSyncStatus())).services.tigerSync)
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
