import type { Page } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import type { RequestListener } from "node:http";
import { join } from "node:path";
import { withDesktop } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";
import { fakeStudentId, withFakeTigerDuckLogin } from "./fixtures/school-login";
import { openSettings, signInFromSettings, signOutInSettings } from "./fixtures/settings";
import { loginScreen, signInToSchool, skipStartupLogin } from "./fixtures/sign-in";
import { fakeTimetable } from "./fixtures/timetable";

test.use({ systemLanguages: ["en-US"] });

const otherStudentId = "OTHER-STUDENT";
const past = "2026-01-01T00:00:00.000Z";

interface Stamped {
  value: unknown;
  at: string;
}

interface FakeSettings {
  document: Record<string, Stamped> | null;
  revision: number;
  /** While true the settings endpoints fail, as when the backend is unreachable. */
  offline: boolean;
  /** Answer the first PUT with a 409 carrying `conflictDocument`, then accept writes again. */
  conflictOnce?: Record<string, Stamped>;
  /** Answer PUTs with 200 {} without recording them (no revision acknowledgement). */
  putWithoutRevision?: boolean;
  syncRevision?: number;
  syncChanges?: Array<{ entity_type: string; operation: string }>;
  puts: { document: Record<string, unknown>; baseRevision: unknown }[];
  reports?: Record<string, unknown>[];
}

function fakeBackend(settings: FakeSettings): RequestListener {
  return withFakeTigerDuckLogin(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const json = (status: number, value: unknown) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown> : {};
    if (url.pathname === "/v4/settings/schedule_display") {
      if (settings.offline) return json(500, { error: "backend_down" });
      if (request.method === "GET") {
        if (!settings.document) return json(404, { error: "settings_document_not_found" });
        return json(200, { document: settings.document, revision: settings.revision });
      }
      if (request.method === "PUT") {
        settings.puts.push({ document: body.document as Record<string, unknown>, baseRevision: body.base_revision });
        if (settings.conflictOnce) {
          const document = settings.conflictOnce;
          settings.conflictOnce = undefined;
          settings.document = document;
          settings.revision += 1;
          return json(409, { server: { document, revision: settings.revision } });
        }
        const expected = settings.document ? settings.revision : null;
        if (body.base_revision !== expected) {
          return json(409, { server: { document: settings.document ?? {}, revision: settings.revision } });
        }
        if (settings.putWithoutRevision) return json(200, {});
        settings.document = body.document as Record<string, Stamped>;
        settings.revision += 1;
        return json(200, { revision: settings.revision });
      }
    }
    if (url.pathname === "/v4/settings/pen_pals") {
      // A never-written pen_pals document reads as empty: 404 with this error code,
      // like the other fakes, so settings reconciliation can succeed.
      if (request.method === "GET") return json(404, { error: "settings_document_not_found" });
      return json(200, { revision: 1 });
    }
    if (url.pathname === "/v4/sync/applied") {
      (settings.reports ??= []).push(body);
      return response.writeHead(204).end();
    }
    if (url.pathname.endsWith("/preferences")) return json(200, {});
    if (url.pathname === "/v4/sync/revision") return json(200, { revision: settings.syncRevision ?? 1 });
    if (url.pathname === "/v4/sync/full") return json(200, {
      current_revision: settings.syncRevision ?? 1, courses: [], course_overrides: [], assignments: [], assignment_overrides: [],
    });
    if (url.pathname === "/v4/sync") return json(200, {
      current_revision: settings.syncRevision ?? 1, returned_until_revision: settings.syncRevision ?? 1,
      has_more: false, changes: settings.syncChanges ?? [],
    });
    return response.writeHead(404).end();
  });
}

/** Waits until no backend request has started for two polls in a row, so a sync pass has finished. */
async function awaitBackendQuiescence(requests: () => number) {
  for (let stable = 0; stable < 2;) {
    const seen = requests();
    await new Promise((resolve) => setTimeout(resolve, 300));
    stable = requests() === seen ? stable + 1 : 0;
  }
}

async function signInToClassTable(page: Page) {
  await expect(await signInToSchool(page)).toHaveCount(0);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await expect(page.getByRole("table", { name: "Class table" }).getByRole("button", { name: /^Software Eng/ }).first()).toBeVisible();
}

test("another device's classroom choice reaches the timetable, and this device's other choice keeps the phone's settings", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  const settings: FakeSettings = { document: null, revision: 0, offline: false, puts: [] };
  backendHandler.respond = fakeBackend(settings);

  await signInToClassTable(page);
  const table = page.getByRole("table", { name: "Class table" });
  await expect.poll(async () => (await table.textContent())?.includes("IB-301")).toBe(true);
  // Opt-in rendering captures for docs/acceptance/222/206 (set YOUR_TEST_OUTPUT to a directory).
  const captures = process.env.YOUR_TEST_OUTPUT;
  if (captures) {
    await mkdir(captures, { recursive: true });
    await table.screenshot({ path: join(captures, "before-classrooms-shown.png") });
  }
  // Another device writes its choices; the next refresh adopts them.
  settings.document = {
    room: { value: false, at: past },
    pin_today: { value: true, at: past },
    card_text_scale: { value: 0.9, at: past },
    future: { value: 3, at: past },
  };
  settings.revision = 5;
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  // The synced `room` choice is drawn live: the courses stay, their classrooms go.
  await expect.poll(async () => (await table.textContent())?.includes("IB-301")).toBe(false);
  if (captures) {
    await table.screenshot({ path: join(captures, "after-classrooms-hidden.png") });
    await writeFile(join(captures, "captures.json"), JSON.stringify({
      scenario: "fake schedule_display document with room=false adopted on sign-in",
      before: "class timetable drawn with classrooms (IB-301 visible)",
      after: "same courses drawn without classrooms; no reload",
      serverDocumentBefore: settings.document,
    }, null, 2));
  }
  await expect(table.getByRole("button", { name: /^Software Eng/ }).first()).toBeVisible();
  // Adopting what the server already holds writes nothing back.
  expect(settings.puts).toHaveLength(0);

  const general = await openSettings(desktop, page);
  await expect(general.getByRole("switch", { name: "Show classrooms" })).not.toBeChecked();
  await general.getByRole("switch", { name: "Outline required courses" }).check();
  await expect.poll(() => settings.puts.length).toBe(1);
  const sent = settings.puts[0];
  expect(sent.baseRevision).toBe(5);
  expect(sent.document).toMatchObject({
    room: { value: false },
    outline_required: { value: true },
    pin_today: { value: true },
    card_text_scale: { value: 0.9 },
    future: { value: 3 },
  });
  await expect(general.getByRole("switch", { name: "Outline required courses" })).toBeChecked();
});

test("a write answered with a conflict merges the newer server copy and writes once more", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  const settings: FakeSettings = {
    document: { room: { value: false, at: past } },
    revision: 1,
    offline: false,
    conflictOnce: {
      room: { value: false, at: past },
      periods_abc: { value: true, at: past },
    },
    puts: [],
  };
  backendHandler.respond = fakeBackend(settings);

  await signInToClassTable(page);
  const general = await openSettings(desktop, page);
  await general.getByRole("switch", { name: "Outline required courses" }).check();
  await expect.poll(() => settings.puts.length).toBe(2);
  expect(settings.puts[1].baseRevision).toBe(2);
  expect(settings.puts[1].document).toMatchObject({
    room: { value: false },
    periods_abc: { value: true },
    outline_required: { value: true },
  });
  await expect(general.getByRole("switch", { name: "Show all periods" })).toBeChecked();
});

test("a choice made before the first sign-in is kept and reaches the server on the first sync", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  const settings: FakeSettings = { document: null, revision: 0, offline: false, puts: [] };
  backendHandler.respond = fakeBackend(settings);

  await skipStartupLogin(page);
  const general = await openSettings(desktop, page);
  await general.getByRole("switch", { name: "Show all periods" }).check();

  await signInFromSettings(desktop, page);
  await expect.poll(() => settings.puts.length).toBe(1);
  expect(settings.puts[0].baseRevision).toBeNull();
  expect(settings.puts[0].document).toMatchObject({ periods_abc: { value: true } });
  expect(settings.puts[0].document).not.toHaveProperty("room");
});

test("an offline choice survives signing out and back in as the same student, but never reaches another student", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering", { studentIds: [fakeStudentId, otherStudentId] });
  const settings: FakeSettings = { document: null, revision: 0, offline: true, puts: [] };
  backendHandler.respond = fakeBackend(settings);

  await signInToClassTable(page);
  const general = await openSettings(desktop, page);
  await general.getByRole("switch", { name: "Show all periods" }).check();
  await expect(general.getByRole("switch", { name: "Show all periods" })).toBeChecked();

  // Back online, still signed in: the queued choice is sent.
  settings.offline = false;
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect.poll(() => settings.puts.length).toBe(1);
  expect(settings.puts[0].document).toMatchObject({ periods_abc: { value: true } });

  // The same student returning keeps the synced choice even with TigerSync left off at sign-in.
  await signOutInSettings(desktop, page);
  await expect(await loginScreen(page)).toBeVisible();
  await expect(await signInToSchool(page)).toHaveCount(0);
  const again = await openSettings(desktop, page, "general");
  await expect(again.getByRole("switch", { name: "Show all periods" })).toBeChecked();

  // Another student starts from the defaults; the first student's choice is neither shown nor sent.
  const putsBefore = settings.puts.length;
  await signOutInSettings(desktop, page);
  await expect(await signInToSchool(page, { studentId: otherStudentId })).toHaveCount(0);
  const other = await openSettings(desktop, page, "general");
  await expect(other.getByRole("switch", { name: "Show all periods" })).not.toBeChecked();
  expect(settings.puts.length).toBe(putsBefore);
});

// Mac: `DisplayChoicesOwner.forgetChoices(unlessOwnedBy:)` at a successful school sign-in,
// before the new student is published â€” ownership must not wait for the device registration
// (or any backend sync) to finish.
test("account change while the next device registration stalls", async ({ desktop, page, schoolHandler, backendHandler }) => {
  schoolHandler.respond = fakeTimetable("Software Engineering", { studentIds: [fakeStudentId, otherStudentId] });
  const settings: FakeSettings = { document: null, revision: 0, offline: false, puts: [] };
  const backend = fakeBackend(settings);
  let stall = false, waiting = 0, requests = 0;
  const release = Promise.withResolvers<void>();
  backendHandler.respond = async (req, res) => {
    requests++;
    if (stall && req.url?.endsWith("/preferences")) {
      waiting++; await release.promise;
      if (req.destroyed || res.destroyed) return;
    }
    return backend(req, res);
  };
  await signInToClassTable(page);
  const first = await openSettings(desktop, page, "general");
  await first.getByRole("switch", { name: "Show all periods" }).check();
  await expect.poll(() => settings.puts.length).toBe(1);
  await signOutInSettings(desktop, page);
  await expect(await loginScreen(page)).toBeVisible();
  // The next student's own backend document starts empty.
  settings.document = null; settings.revision = 0;
  stall = true;
  try {
    const login = await loginScreen(page);
    await login.getByRole("switch", { name: "Enable TigerSync", exact: true }).check();
    await expect(await signInToSchool(page, { studentId: otherStudentId })).toHaveCount(0);
    const other = await openSettings(desktop, page, "general");
    const toggle = other.getByRole("switch", { name: "Show all periods" });
    await expect(toggle).toBeVisible();
    await expect.poll(() => waiting).toBeGreaterThan(0);
    // Still stalled on registration: the first student's choice must already be gone.
    await expect(toggle).not.toBeChecked();
    // A choice the second student makes now is theirs alone and survives the release.
    await toggle.check();
    await expect(toggle).toBeChecked();
    release.resolve();
    await expect.poll(() => settings.puts.length).toBe(2);
    expect(settings.puts[1].document).toMatchObject({ periods_abc: { value: true } });
    await expect(toggle).toBeChecked();
    // Let the follow-up pass finish so the app closes with nothing in flight.
    await awaitBackendQuiescence(() => requests);
  } finally { release.resolve(); }
});

test("the same student's offline choice survives a restart, another student's restored sign-in does not inherit it", async ({
  backendHandler, schoolHandler, desktopOptions,
}, testInfo) => {
  schoolHandler.respond = fakeTimetable("Software Engineering", { studentIds: [fakeStudentId, otherStudentId] });
  const settings: FakeSettings = { document: null, revision: 0, offline: true, puts: [] };
  const backend = fakeBackend(settings);
  let stall = false, waiting = 0, requests = 0, displayRequests = 0;
  const release = Promise.withResolvers<void>();
  backendHandler.respond = async (req, res) => {
    requests++;
    if (req.url?.endsWith("/settings/schedule_display")) displayRequests++;
    if (stall && req.url?.endsWith("/preferences")) {
      waiting++; await release.promise;
      // The app may have closed while this registration was stalled.
      if (req.destroyed || res.destroyed) return;
    }
    return backend(req, res);
  };
  const launch = (run: (desktop: import("@playwright/test").ElectronApplication, page: Page) => Promise<void>) =>
    withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      await page.locator("#root > *").first().waitFor({ state: "attached" });
      await run(desktop, page);
    }, testInfo, { ...desktopOptions, testKeystore: "available" as const });
  try {
    // First student leaves an unsent (offline) choice and the app closes.
    await launch(async (desktop, page) => {
      await expect(await signInToSchool(page)).toHaveCount(0);
      const general = await openSettings(desktop, page, "general");
      await general.getByRole("switch", { name: "Show all periods" }).check();
      await expect(general.getByRole("switch", { name: "Show all periods" })).toBeChecked();
      await desktop.close();
    });
    // Restarted as the same student, the unsent choice is still theirs.
    await launch(async (desktop, page) => {
      await expect(page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true })).toBeVisible();
      const general = await openSettings(desktop, page, "general");
      await expect(general.getByRole("switch", { name: "Show all periods" })).toBeChecked();
      const settingsPage = await signOutInSettings(desktop, page);
      // The offline choice is unsent, so signing out asks first.
      await settingsPage.getByRole("alertdialog", { name: "Sign out", exact: true })
        .getByRole("button", { name: "Sign out", exact: true }).click();
      await expect(await loginScreen(page)).toBeVisible();
      await (await loginScreen(page)).getByRole("switch", { name: "Enable TigerSync", exact: true }).check();
      stall = true;
      await expect(await signInToSchool(page, { studentId: otherStudentId })).toHaveCount(0);
      await expect.poll(() => waiting).toBeGreaterThan(0);
      // Close while the second student's registration is still stalled.
      await desktop.close();
    });
    // Restarted into the second student's restored sign-in, with registration stalled
    // again, the first student's choice must not show.
    const waitsBeforeRelaunch = waiting;
    await launch(async (desktop, page) => {
      await expect(page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true })).toBeVisible();
      await expect.poll(() => waiting).toBeGreaterThan(waitsBeforeRelaunch);
      const other = await openSettings(desktop, page, "general");
      await expect(other.getByRole("switch", { name: "Show all periods" })).not.toBeChecked();
      expect(settings.puts).toHaveLength(0);
      // Release and let the pass finish (it still cannot send the offline choice), so the
      // app closes with nothing in flight and the choice is still not shown afterwards.
      const displayBefore = displayRequests;
      release.resolve();
      await expect.poll(() => displayRequests).toBeGreaterThan(displayBefore);
      await awaitBackendQuiescence(() => requests);
      await expect(other.getByRole("switch", { name: "Show all periods" })).not.toBeChecked();
      expect(settings.puts).toHaveLength(0);
    });
  } finally { stall = false; release.resolve(); }
});

test("two display switches changed together both persist and both sync", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  const settings: FakeSettings = { document: null, revision: 0, offline: false, puts: [], reports: [] };
  backendHandler.respond = fakeBackend(settings);

  await signInToClassTable(page);
  const general = await openSettings(desktop, page);
  await expect(general.getByRole("switch", { name: "Show classrooms" })).toBeChecked();
  await expect(general.getByRole("switch", { name: "Outline required courses" })).not.toBeChecked();
  // Change both switches in the same turn through the same device-setting call
  // the switches make, so both edits are in flight together (saving state is per
  // switch), as a student toggling them quickly would. Sequential Playwright
  // clicks are each waited on and do not overlap in the main process.
  await page.evaluate(async () => {
    await Promise.all([
      window.tigerDuck.setDeviceSetting("showClassroomInClassTable", false),
      window.tigerDuck.setDeviceSetting("outlineRequiredCourses", true),
    ]);
  });
  await expect.poll(() => settings.document).toMatchObject({
    room: { value: false },
    outline_required: { value: true },
  });
  await expect.poll(() => settings.puts.at(-1)?.document).toMatchObject({
    room: { value: false },
    outline_required: { value: true },
  });
  await expect(general.getByRole("switch", { name: "Show classrooms" })).not.toBeChecked();
  await expect(general.getByRole("switch", { name: "Outline required courses" })).toBeChecked();
});

test("a schedule write answered without a revision stays unsent and is retried", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  const settings: FakeSettings = {
    document: null, revision: 0, offline: false, puts: [], reports: [], putWithoutRevision: true,
  };
  backendHandler.respond = fakeBackend(settings);

  await signInToClassTable(page);
  const general = await openSettings(desktop, page);
  // Let the sign-in pass report applied, then advance the sync revision so the
  // toggling pass also applies a fresh answer (a settings verdict is owed then).
  await expect.poll(() => settings.reports?.filter((report) => report.result === "applied")).toHaveLength(1);
  settings.syncRevision = 2;
  settings.syncChanges = [{ entity_type: "bulletin", operation: "upsert" }];
  await general.getByRole("switch", { name: "Show all periods" }).check();
  await expect.poll(() => settings.puts.length).toBeGreaterThan(0);
  // The toggling pass settles as a settings failure, never as applied: the write
  // was not acknowledged, so the edit is still unsent (the fake never recorded
  // it). The sign-in pass's own applied report is the only applied one.
  await expect.poll(() => settings.reports?.some((report) => report.code === "settings")).toBe(true);
  expect(settings.reports?.filter((report) => report.result === "applied")).toHaveLength(1);
  expect(settings.document).toBeNull();

  const putsBefore = settings.puts.length;
  settings.putWithoutRevision = false;
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect.poll(() => settings.puts.length).toBeGreaterThan(putsBefore);
  await expect.poll(() => settings.document).toMatchObject({ periods_abc: { value: true } });
  expect(settings.reports?.filter((report) => report.result === "applied")).toHaveLength(1);
});

// Mac: a choice made while TigerSync is off stays queued (`scheduleDisplayPushPending`) and
// merges field by field once it is back on.
test("a choice made with TigerSync off waits, then merges with another device's change to a different field", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  const settings: FakeSettings = { document: { room: { value: false, at: past } }, revision: 1, offline: false, puts: [] };
  const backend = fakeBackend(settings);
  let requests = 0;
  backendHandler.respond = (req, res) => {
    requests++;
    return backend(req, res);
  };

  await signInToClassTable(page);
  const general = await openSettings(desktop, page, "general");
  const classrooms = general.getByRole("switch", { name: "Show classrooms" });
  const outline = general.getByRole("switch", { name: "Outline required courses" });
  // The server's classroom choice reaches this device before TigerSync goes off.
  await expect(classrooms).not.toBeChecked();

  await openSettings(desktop, page, "tigersync");
  const tigerSync = general.getByRole("switch", { name: "Sync course information" });
  await tigerSync.click();
  await expect(tigerSync).not.toBeChecked();

  // Another device turns classrooms back on; this one outlines required courses.
  const remote = { room: { value: true, at: "2026-02-01T00:00:00.000Z" } };
  settings.document = remote;
  settings.revision = 2;
  await openSettings(desktop, page, "general");
  await outline.check();
  await expect(outline).toBeChecked();

  // Run one whole pass with TigerSync off, so an empty write list is not just an early look.
  const lastSynced = () => page.evaluate(async () =>
    (await window.tigerDuck.getSyncStatus()).services.tigerSync.lastSyncedAt ?? "");
  await awaitBackendQuiescence(() => requests);
  const syncedBefore = await lastSynced();
  await page.evaluate(() => window.tigerDuck.requestTigerSync());
  expect((await lastSynced()) > syncedBefore).toBe(true);
  expect(settings.puts).toHaveLength(0);
  await expect(classrooms).not.toBeChecked();
  await expect(outline).toBeChecked();

  await openSettings(desktop, page, "tigersync");
  await tigerSync.click();
  await expect(tigerSync).toBeChecked();
  await expect.poll(() => settings.puts.length).toBe(1);
  expect(settings.puts[0].baseRevision).toBe(2);
  expect(settings.puts[0].document).toEqual({
    ...remote,
    outline_required: { value: true, at: expect.any(String) },
  });
  await openSettings(desktop, page, "general");
  await expect(classrooms).toBeChecked();
  await expect(outline).toBeChecked();

  // Both changes are on the server, so a later pass has nothing left to write.
  await awaitBackendQuiescence(() => requests);
  await page.evaluate(() => window.tigerDuck.requestTigerSync());
  expect(settings.puts).toHaveLength(1);
});
