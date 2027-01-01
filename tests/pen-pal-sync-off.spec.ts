import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { desktopProfilePath } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";
import { fakeDeviceRegistration, withFakeTigerDuckLogin } from "./fixtures/school-login";
import { openSettings } from "./fixtures/settings";
import { signInToSchool } from "./fixtures/sign-in";
import { fakeTimetable } from "./fixtures/timetable";

// #218: turning TigerSync or course sync off on the last sharing device asks first (Mac
// SyncOffQuestion). Cancelling changes nothing; confirming sends the switch change to the
// backend once before the local switch goes off; a failure rolls back to the real setting.

const pennyId = "0b6f2b0e-52c7-4b0c-9e0f-6a1f4c1d2e3f";

type PreferencesAnswer = "echo" | "empty" | "wrong-type" | "contradictory";

interface BackendState {
  lastSharingDevice: boolean | undefined;
  withPenPal: boolean;
  failPreferences: boolean;
  preferencesAnswer: PreferencesAnswer;
  holdNextList: boolean;
  releaseList: (() => void) | undefined;
  preferencesPatches: Record<string, unknown>[];
  listReads: number;
  classTableReads: number;
}

function backend(state: BackendState) {
  return withFakeTigerDuckLogin(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const json = (value: unknown, etag?: string) => {
      request.resume();
      response.writeHead(200, {
        "content-type": "application/json",
        ...(etag ? { etag } : {}),
      }).end(JSON.stringify(value));
    };
    if (url.pathname === "/v4/devices/register") return json(fakeDeviceRegistration);
    if (url.pathname === "/v4/settings/schedule_display" || url.pathname === "/v4/settings/pen_pals") {
      // A never-written settings document (schedule_display #206, pen_pals #219) reads as
      // empty on the Mac backend: 404 with this error code, not a bare 404.
      if (request.method === "GET") {
        request.resume();
        return response.writeHead(404, { "content-type": "application/json" })
          .end(JSON.stringify({ error: "settings_document_not_found" }));
      }
      return json({ revision: 1 });
    }
    if (url.pathname.endsWith("/preferences")) {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = (chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}) as Record<string, unknown>;
      state.preferencesPatches.push(body);
      if (state.failPreferences) {
        return response.writeHead(500, { "content-type": "application/json" })
          .end(JSON.stringify({ error: "fixture_unavailable" }));
      }
      // Mac (PushAPIDTO DevicePreferencesResponse) requires explicit Booleans; a confirmed
      // turn-off is taken only when the affected field comes back false.
      if (state.preferencesAnswer === "empty") return json({});
      if (state.preferencesAnswer === "wrong-type") {
        return json({ cloud_sync_enabled: "false", sync_courses: "false" });
      }
      if (state.preferencesAnswer === "contradictory") {
        return json({ cloud_sync_enabled: true, sync_courses: true });
      }
      return json(body);
    }
    if (url.pathname === "/v4/sync/revision") return json({ revision: 1 });
    if (url.pathname === "/v4/sync/full") {
      return json({ current_revision: 1, roster_requests: [], courses: [], course_overrides: [], assignments: [], assignment_overrides: [] });
    }
    if (url.pathname === "/v4/sync/courses/upload") return json({ accepted_keys: [] });
    if (url.pathname === "/v4/pen-pals") {
      state.listReads += 1;
      const answer = () => {
        if (request.headers["if-none-match"] === '"v1"') {
          request.resume();
          return response.writeHead(304).end();
        }
        return json({
          pen_pals: state.withPenPal ? [{
            id: pennyId,
            student_id: "B20000001",
            name: "Penny",
            paired_at: "2026-12-09T01:45:00.000Z",
            allows_me: { live_class_table: true, clubs: false, assignments: false },
            i_allow: { live_class_table: true, clubs: false, assignments: false },
            paused: false,
            paused_by: null,
            versions: { class_table: "a1", clubs: "0", assignments: "0" },
          }] : [],
          ...(state.lastSharingDevice === undefined ? {} : { last_sharing_device: state.lastSharingDevice }),
          version: "v1",
        }, '"v1"');
      };
      if (state.holdNextList) {
        state.holdNextList = false;
        return new Promise<void>((resolveGate) => {
          state.releaseList = () => { answer(); resolveGate(); };
        });
      }
      return answer();
    }
    if (url.pathname === `/v4/pen-pals/${pennyId}/class-table`) {
      state.classTableReads += 1;
      return json({ terms: [{ semester: "1151", courses: [{ course_no: "CS1010001", color: null }] }], version: "a1" });
    }
    request.resume();
    response.writeHead(404).end();
  });
}

function newState(overrides: Partial<BackendState> = {}): BackendState {
  return {
    lastSharingDevice: true,
    withPenPal: true,
    failPreferences: false,
    preferencesAnswer: "echo",
    holdNextList: false,
    releaseList: undefined,
    preferencesPatches: [],
    listReads: 0,
    classTableReads: 0,
    ...overrides,
  };
}

async function messages(page: Page) {
  return page.evaluate(async () => (await window.tigerDuck.getLocalization()).messages);
}

async function shot(page: Page, name: string) {
  const dir = process.env.T218_CAPTURES;
  if (!dir) return;
  await mkdir(dir, { recursive: true });
  await page.screenshot({ path: join(dir, name) });
}

async function signInWithPenPal(page: Page) {
  await expect(await signInToSchool(page)).toHaveCount(0);
  await expect.poll(() => page.evaluate(async () => (await window.tigerDuck.getSyncStatus()).device.registered)).toBe(true);
  const text = await messages(page) as Record<string, string>;
  await page.getByRole("navigation").getByRole("button", { name: text.feature_class_table, exact: true }).click();
}

async function preferences(page: Page) {
  return page.evaluate(() => window.tigerDuck.getTigerSyncPreferences());
}

async function importedPenPals(page: Page) {
  const people: { penPal?: { pairingId: string } }[] =
    await page.evaluate(() => window.tigerDuck.getImportedTimetables());
  return people.filter((person) => person.penPal);
}

test.describe("English", () => {
  test.use({ systemLanguages: ["en-US"] });

  test("cancelling keeps the switch and sharing, confirming sends once, and turning back on refetches", async ({
    desktop, page, schoolHandler, backendHandler,
  }) => {
    const state = newState();
    backendHandler.respond = backend(state);
    schoolHandler.respond = fakeTimetable("Software Engineering", {
      importedCourse: (_semester, courseNo) => ({
        CourseName: `${courseNo} Lecture`, Node: "M1", ClassRoomNo: "IB-405", CreditPoint: 3,
      }),
    });
    await signInWithPenPal(page);
    await expect.poll(() => state.classTableReads).toBeGreaterThan(0);
    const settings = await openSettings(desktop, page, "tigersync");
    const text = await messages(settings);
    const tigerSync = settings.getByRole("switch", { name: text.sync_courses_toggle });
    await expect(tigerSync).toBeChecked();
    await shot(settings, "en-before.png");

    const patchesBefore = state.preferencesPatches.length;
    const listsBefore = state.listReads;
    await tigerSync.click();
    const dialog = settings.getByRole("alertdialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(text.sync_off_pen_pals_title.replace("%1$@", text.sync_courses_toggle));
    // Independent expectation: sharing pauses, pairing remains (owner wording for #218).
    await expect(dialog).toContainText("Class table sharing with all pen pals will pause. You’ll stay paired.");
    await shot(settings, "en-confirmation.png");

    await dialog.getByRole("button", { name: text.action_cancel, exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(tigerSync).toBeChecked();
    expect((await preferences(page)).cloud_sync_enabled).toBe(true);
    expect(state.preferencesPatches).toHaveLength(patchesBefore);
    expect(await importedPenPals(page)).toHaveLength(1);
    await shot(settings, "en-cancelled.png");

    await tigerSync.click();
    await expect(settings.getByRole("alertdialog")).toBeVisible();
    await settings.getByRole("alertdialog")
      .getByRole("button", { name: text.action_turn_off, exact: true }).click();
    await expect(tigerSync).not.toBeChecked();
    expect((await preferences(page)).cloud_sync_enabled).toBe(false);
    expect(state.preferencesPatches.slice(patchesBefore).filter((body) => body.cloud_sync_enabled === false))
      .toHaveLength(1);
    // Not an unpairing: the cached pen pal is still there, just not drawn while sync is off.
    await expect.poll(async () => (await importedPenPals(page)).length).toBe(0);
    await shot(settings, "en-confirmed.png");

    const listsAtOff = state.listReads;
    await tigerSync.click();
    await expect(tigerSync).toBeChecked();
    await expect.poll(() => state.listReads).toBeGreaterThan(listsAtOff);
    await expect.poll(async () => (await importedPenPals(page)).map((person) => person.penPal?.pairingId))
      .toEqual([pennyId]);
    await shot(settings, "en-restored.png");
    expect(listsBefore).toBeGreaterThan(0);
  });

  test("when the imported list cannot be read, turning TigerSync off asks instead of pausing silently", async ({
    desktop, page, schoolHandler, backendHandler,
  }, testInfo) => {
    const state = newState();
    backendHandler.respond = backend(state);
    schoolHandler.respond = fakeTimetable("Software Engineering", {
      importedCourse: (_semester, courseNo) => ({
        CourseName: `${courseNo} Lecture`, Node: "M1", ClassRoomNo: "IB-405", CreditPoint: 3,
      }),
    });
    await signInWithPenPal(page);
    await expect.poll(() => state.classTableReads).toBeGreaterThan(0);
    const settings = await openSettings(desktop, page, "tigersync");
    const text = await messages(settings);
    const tigerSync = settings.getByRole("switch", { name: text.sync_courses_toggle });
    await expect(tigerSync).toBeChecked();
    expect(await importedPenPals(page)).toHaveLength(1);

    // A directory at the imported-list cache path makes the local read reject (EISDIR),
    // as an unreadable cache file would; the separate preferences file still reads fine.
    const imported = desktopProfilePath(testInfo, "feature-cache", "personal", "timetable", "imported.json");
    await rm(imported);
    await mkdir(imported);
    try {
      const patchesBefore = state.preferencesPatches.length;
      await tigerSync.click();
      const dialog = settings.getByRole("alertdialog");
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText(text.sync_off_pen_pals_title.replace("%1$@", text.sync_courses_toggle));
      await expect(dialog).toContainText("Class table sharing with all pen pals will pause. You’ll stay paired.");
      await dialog.getByRole("button", { name: text.action_cancel, exact: true }).click();
      await expect(dialog).toBeHidden();
      await expect(tigerSync).toBeChecked();
      expect((await preferences(page)).cloud_sync_enabled).toBe(true);
      expect(state.preferencesPatches).toHaveLength(patchesBefore);
    } finally {
      await rm(imported, { recursive: true, force: true });
    }
  });

  test("a device that is not the last sharing one turns Class table off without asking", async ({
    desktop, page, schoolHandler, backendHandler,
  }) => {
    const state = newState({ lastSharingDevice: false });
    backendHandler.respond = backend(state);
    schoolHandler.respond = fakeTimetable("Software Engineering");
    await signInWithPenPal(page);
    await expect.poll(() => state.classTableReads).toBeGreaterThan(0);
    const settings = await openSettings(desktop, page, "tigersync");
    const text = await messages(settings);
    const classTable = settings.getByRole("switch", { name: text.cloud_sync_class_table });
    await classTable.click();
    // The switch also shows off while the backend's answer is still being read, so wait for
    // the saved setting before checking what the turn-off left behind.
    await expect.poll(async () => (await preferences(page)).sync_courses).toBe(false);
    await expect(settings.getByRole("alertdialog")).toHaveCount(0);
    await expect(classTable).not.toBeChecked();
    expect(state.preferencesPatches.filter((body) => body.sync_courses === false)).toHaveLength(1);
  });

  test("when the backend does not say, Class table asks by its own name", async ({
    desktop, page, schoolHandler, backendHandler,
  }) => {
    const state = newState({ lastSharingDevice: undefined });
    backendHandler.respond = backend(state);
    schoolHandler.respond = fakeTimetable("Software Engineering");
    await signInWithPenPal(page);
    await expect.poll(() => state.classTableReads).toBeGreaterThan(0);
    const settings = await openSettings(desktop, page, "tigersync");
    const text = await messages(settings);
    const classTable = settings.getByRole("switch", { name: text.cloud_sync_class_table });
    await classTable.click();
    const dialog = settings.getByRole("alertdialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(text.sync_off_pen_pals_title.replace("%1$@", text.cloud_sync_class_table));
    await dialog.getByRole("button", { name: text.action_cancel, exact: true }).click();
    await expect(classTable).toBeChecked();
    expect((await preferences(page)).sync_courses).toBe(true);
    expect(state.preferencesPatches.filter((body) => body.sync_courses === false)).toHaveLength(0);
  });

  test("a failed turn-off stays on, shows the network alert and changes no setting", async ({
    desktop, page, schoolHandler, backendHandler,
  }) => {
    const state = newState();
    backendHandler.respond = backend(state);
    schoolHandler.respond = fakeTimetable("Software Engineering");
    await signInWithPenPal(page);
    await expect.poll(() => state.classTableReads).toBeGreaterThan(0);
    const settings = await openSettings(desktop, page, "tigersync");
    const text = await messages(settings);
    const tigerSync = settings.getByRole("switch", { name: text.sync_courses_toggle });
    state.failPreferences = true;
    await tigerSync.click();
    await settings.getByRole("alertdialog")
      .getByRole("button", { name: text.action_turn_off, exact: true }).click();
    const failed = settings.getByRole("alertdialog", { name: text.error_network_unavailable });
    await expect(failed).toBeVisible();
    await failed.getByRole("button", { name: text.action_confirm, exact: true }).click();
    await expect(failed).toBeHidden();
    await expect(tigerSync).toBeChecked();
    expect((await preferences(page)).cloud_sync_enabled).toBe(true);
    expect(await importedPenPals(page)).toHaveLength(1);
  });

  test("an empty preferences answer keeps TigerSync on and shows failure", async ({
    desktop, page, schoolHandler, backendHandler,
  }) => {
    const state = newState({ preferencesAnswer: "empty" });
    backendHandler.respond = backend(state);
    schoolHandler.respond = fakeTimetable("Software Engineering");
    await signInWithPenPal(page);
    await expect.poll(() => state.classTableReads).toBeGreaterThan(0);
    const settings = await openSettings(desktop, page, "tigersync");
    const text = await messages(settings);
    const tigerSync = settings.getByRole("switch", { name: text.sync_courses_toggle });
    await expect(tigerSync).toBeChecked();
    const patchesBefore = state.preferencesPatches.length;
    await tigerSync.click();
    const dialog = settings.getByRole("alertdialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("Class table sharing with all pen pals will pause. You’ll stay paired.");
    await dialog.getByRole("button", { name: text.action_turn_off, exact: true }).click();
    const failed = settings.getByRole("alertdialog", { name: text.error_network_unavailable });
    await expect(failed).toBeVisible();
    await failed.getByRole("button", { name: text.action_confirm, exact: true }).click();
    await expect(tigerSync).toBeChecked();
    expect((await preferences(page)).cloud_sync_enabled).toBe(true);
    expect(await importedPenPals(page)).toHaveLength(1);
    expect(state.preferencesPatches.slice(patchesBefore).filter((body) => body.cloud_sync_enabled === false))
      .toHaveLength(1);
  });

  test("a wrong-type preferences answer keeps Class table on without asking on a non-last device", async ({
    desktop, page, schoolHandler, backendHandler,
  }) => {
    const state = newState({ lastSharingDevice: false, preferencesAnswer: "wrong-type" });
    backendHandler.respond = backend(state);
    schoolHandler.respond = fakeTimetable("Software Engineering");
    await signInWithPenPal(page);
    await expect.poll(() => state.classTableReads).toBeGreaterThan(0);
    const settings = await openSettings(desktop, page, "tigersync");
    const text = await messages(settings);
    const classTable = settings.getByRole("switch", { name: text.cloud_sync_class_table });
    await expect(classTable).toBeChecked();
    await classTable.click();
    const failed = settings.getByRole("alertdialog", { name: text.error_network_unavailable });
    await expect(failed).toBeVisible();
    await failed.getByRole("button", { name: text.action_confirm, exact: true }).click();
    await expect(classTable).toBeChecked();
    expect((await preferences(page)).sync_courses).toBe(true);
    expect(state.preferencesPatches.filter((body) => body.sync_courses === false)).toHaveLength(1);
  });

  test("a contradictory preferences answer keeps Class table on when the backend is silent", async ({
    desktop, page, schoolHandler, backendHandler,
  }) => {
    const state = newState({ lastSharingDevice: undefined, preferencesAnswer: "contradictory" });
    backendHandler.respond = backend(state);
    schoolHandler.respond = fakeTimetable("Software Engineering");
    await signInWithPenPal(page);
    await expect.poll(() => state.classTableReads).toBeGreaterThan(0);
    const settings = await openSettings(desktop, page, "tigersync");
    const text = await messages(settings);
    const classTable = settings.getByRole("switch", { name: text.cloud_sync_class_table });
    await expect(classTable).toBeChecked();
    await classTable.click();
    const dialog = settings.getByRole("alertdialog");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: text.action_turn_off, exact: true }).click();
    const failed = settings.getByRole("alertdialog", { name: text.error_network_unavailable });
    await expect(failed).toBeVisible();
    await failed.getByRole("button", { name: text.action_confirm, exact: true }).click();
    await expect(classTable).toBeChecked();
    expect((await preferences(page)).sync_courses).toBe(true);
    expect(await importedPenPals(page)).toHaveLength(1);
  });

  test("an empty preferences answer does not block an ordinary turn-off without pen pals", async ({
    desktop, page, schoolHandler, backendHandler,
  }) => {
    const state = newState({ withPenPal: false, preferencesAnswer: "empty" });
    backendHandler.respond = backend(state);
    schoolHandler.respond = fakeTimetable("Software Engineering");
    await signInWithPenPal(page);
    await expect.poll(() => state.listReads).toBeGreaterThan(0);
    const settings = await openSettings(desktop, page, "tigersync");
    const text = await messages(settings);
    const tigerSync = settings.getByRole("switch", { name: text.sync_courses_toggle });
    await tigerSync.click();
    await expect(tigerSync).not.toBeChecked();
    await expect(settings.getByRole("alertdialog")).toHaveCount(0);
    expect((await preferences(page)).cloud_sync_enabled).toBe(false);
  });

  test("without a pen pal no question is asked", async ({ desktop, page, schoolHandler, backendHandler }) => {
    const state = newState({ withPenPal: false });
    backendHandler.respond = backend(state);
    schoolHandler.respond = fakeTimetable("Software Engineering");
    await signInWithPenPal(page);
    await expect.poll(() => state.listReads).toBeGreaterThan(0);
    const settings = await openSettings(desktop, page, "tigersync");
    const text = await messages(settings);
    const tigerSync = settings.getByRole("switch", { name: text.sync_courses_toggle });
    await tigerSync.click();
    await expect(tigerSync).not.toBeChecked();
    await expect(settings.getByRole("alertdialog")).toHaveCount(0);
    expect((await preferences(page)).cloud_sync_enabled).toBe(false);
  });

  test("turning the switch back on while the answer is read asks nothing", async ({
    desktop, page, schoolHandler, backendHandler,
  }) => {
    const state = newState();
    backendHandler.respond = backend(state);
    schoolHandler.respond = fakeTimetable("Software Engineering");
    await signInWithPenPal(page);
    await expect.poll(() => state.classTableReads).toBeGreaterThan(0);
    const settings = await openSettings(desktop, page, "tigersync");
    const text = await messages(settings);
    const tigerSync = settings.getByRole("switch", { name: text.sync_courses_toggle });
    state.holdNextList = true;
    await tigerSync.click();
    await expect(tigerSync).not.toBeChecked();
    await tigerSync.click();
    await expect(tigerSync).toBeChecked();
    state.releaseList?.();
    await page.waitForTimeout(500);
    await expect(settings.getByRole("alertdialog")).toHaveCount(0);
    await expect(tigerSync).toBeChecked();
    expect((await preferences(page)).cloud_sync_enabled).toBe(true);
  });

  test("switching account while asked leaves the old account untouched", async ({
    desktop, page, schoolHandler, backendHandler,
  }) => {
    const state = newState();
    backendHandler.respond = backend(state);
    schoolHandler.respond = fakeTimetable("Software Engineering", {
      studentIds: ["FIXTURE-STUDENT", "B00015991"],
    });
    await signInWithPenPal(page);
    await expect.poll(() => state.classTableReads).toBeGreaterThan(0);
    const settings = await openSettings(desktop, page, "tigersync");
    const text = await messages(settings);
    await settings.getByRole("switch", { name: text.sync_courses_toggle }).click();
    await expect(settings.getByRole("alertdialog")).toBeVisible();
    await page.evaluate(() => window.tigerDuck.signOut());
    await expect(await signInToSchool(page, { studentId: "B00015991" })).toHaveCount(0);
    await page.waitForTimeout(500);
    // The second account's switches are its own (TigerSync off from its sign-in choice), and
    // the first account's question is gone rather than carried over to it.
    const reopened = await openSettings(desktop, page, "tigersync");
    await expect(reopened.getByRole("alertdialog")).toHaveCount(0);
    await expect(reopened.getByRole("switch", { name: text.sync_courses_toggle })).not.toBeChecked();
  });
});

test.describe("Traditional Chinese captures", () => {
  test.use({ systemLanguages: ["zh-Hant"] });

  test("the same turn-off flow in Traditional Chinese", async ({ desktop, page, schoolHandler, backendHandler }) => {
    const state = newState();
    backendHandler.respond = backend(state);
    schoolHandler.respond = fakeTimetable("Software Engineering", {
      importedCourse: (_semester, courseNo) => ({
        CourseName: `${courseNo} Lecture`, Node: "M1", ClassRoomNo: "IB-405", CreditPoint: 3,
      }),
    });
    await signInWithPenPal(page);
    await expect.poll(() => state.classTableReads).toBeGreaterThan(0);
    const settings = await openSettings(desktop, page, "tigersync");
    const text = await messages(settings);
    const tigerSync: Locator = settings.getByRole("switch", { name: text.sync_courses_toggle });
    await expect(tigerSync).toBeChecked();
    await shot(settings, "zh-before.png");

    await tigerSync.click();
    const dialog = settings.getByRole("alertdialog");
    await expect(dialog).toBeVisible();
    // Independent expectation: 將暫停與所有筆友分享課表，配對關係仍會保留。
    await expect(dialog).toContainText("將暫停與所有筆友分享課表，配對關係仍會保留。");
    await shot(settings, "zh-confirmation.png");

    await dialog.getByRole("button", { name: text.action_cancel, exact: true }).click();
    await expect(tigerSync).toBeChecked();
    await shot(settings, "zh-cancelled.png");

    await tigerSync.click();
    await settings.getByRole("alertdialog")
      .getByRole("button", { name: text.action_turn_off, exact: true }).click();
    await expect(tigerSync).not.toBeChecked();
    await shot(settings, "zh-confirmed.png");

    await tigerSync.click();
    await expect(tigerSync).toBeChecked();
    await expect.poll(async () => (await importedPenPals(page)).length).toBe(1);
    await shot(settings, "zh-restored.png");
  });
});

for (const locale of ["zh-Hant", "en-US"]) {
  test.describe(locale, () => {
    test.use({ systemLanguages: [locale] });
    test("pausing the class table keeps both course choices local until the student answers", async ({
      desktop, page, schoolHandler, backendHandler,
    }) => {
      const state = newState();
      const other = backend(state);
      let updated = false;
      backendHandler.respond = (request, response) => {
        if (request.url !== "/v4/sync/full") return other(request, response);
        response.end(JSON.stringify({
          current_revision: 1, courses: [], assignments: [], assignment_overrides: [],
          course_overrides: [{
            course_key: "client:1232:CS1234567", custom_names: { en: updated ? "Algorithms" : "Software Design" },
            color_hex: updated ? "#da5514" : "#3164b8",
          }],
        }));
      };
      schoolHandler.respond = fakeTimetable("Software Engineering", { language: locale === "zh-Hant" ? "zh" : "en" });
      await signInWithPenPal(page);
      await expect.poll(() => state.classTableReads).toBeGreaterThan(0);
      const tile = page.getByRole("table").getByRole("button", { name: /^Software Design/ }).first();
      await expect(tile).toHaveCSS("border-inline-start-color", "rgb(49, 100, 184)");
      const settings = await openSettings(desktop, page, "tigersync");
      const text = await messages(settings);
      const courses = settings.getByRole("switch", { name: text.cloud_sync_class_table, exact: true });
      await expect(courses).toBeChecked();
      await shot(settings, locale + "-settings.png");
      await courses.click();
      const dialog = settings.getByRole("alertdialog");
      await expect(dialog).toBeVisible();
      await shot(settings, locale + "-pause.png");
      await dialog.getByRole("button", { name: text.action_cancel, exact: true }).click();
      await expect(courses).toBeChecked();
      await courses.click();
      await dialog.getByRole("button", { name: text.action_turn_off, exact: true }).click();
      await expect(courses).not.toBeChecked();
      expect(state.preferencesPatches.at(-1)).toMatchObject({
        sync_courses: false, sync_course_colors: false, sync_course_names: false,
      });
      updated = true;
      await courses.click();
      await expect(dialog).toContainText(text.sync_conflict_reenable_colors_differ);
      await expect(dialog).toContainText(text.sync_conflict_reenable_names_differ);
      await shot(settings, locale + "-conflict.png");
      await expect(tile).toHaveCSS("border-inline-start-color", "rgb(49, 100, 184)");
      await dialog.getByRole("button", { name: text.sync_conflict_use_server }).click();
      await expect(page.getByRole("table").getByRole("button", { name: /^Algorithms/ }).first())
        .toHaveCSS("border-inline-start-color", "rgb(218, 85, 20)");
      await settings.close();
      await shot(page, locale + "-table.png");
    });
  });
}
