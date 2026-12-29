import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import type { RequestListener } from "node:http";
import { dirname } from "node:path";
import type { Page, TestInfo } from "@playwright/test";
import { desktopProfilePath, withDesktop } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";
import { fakePassword, fakeStudentId, fakeTigerDuckSession } from "./fixtures/school-login";
import { fakeTimetable } from "./fixtures/timetable";
import { fakeEmptyTigerSync } from "./fixtures/tigersync";

test.use({ systemLanguages: ["en-US"] });

const key = "client:1232:CS1234567";

// A student could disable a field before it ever synced. There is no previous
// successful sync for those fields, even though the course revision is current.
async function oldProfile(testInfo: TestInfo, { names, colors }: { names: boolean; colors: boolean }) {
  const owner = createHash("sha256").update(fakeStudentId).digest("hex");
  const editedAt = "2025-01-01T00:00:00.000Z";
  const save = async (file: string, data: object) => {
    const path = desktopProfilePath(testInfo, "feature-cache/personal", file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, JSON.stringify({ data: { owner, ...data }, lastUpdatedAt: editedAt }));
  };
  await save("tigersync/preferences.json", {
    value: { cloud_sync_enabled: true, sync_courses: true, sync_course_names: names,
      sync_course_colors: colors, sync_assignments: false },
    reenabled: [],
  });
  await save("tigersync/courses.json", {
    terms: {}, revision: 1, courseIgnoresRead: true, manualDeletesReconciled: true, synced: ["sync_courses"],
  });
  await save("timetable/course-overrides.json", { courses: { [key]: {
    names: { en: { value: "Desktop", editedAt, synced: names || undefined } }, color: { value: "#3164b8", editedAt, synced: colors || undefined },
  } } });
}

function phone() {
  const other = fakeEmptyTigerSync();
  const state = {
    name: "Phone", color: "", reads: 0, refuse: false,
    edits: [] as Record<string, unknown>[], preferences: [] as Record<string, unknown>[],
  };
  const respond: RequestListener = async (request, response) => {
    const path = decodeURIComponent(new URL(request.url!, "http://localhost").pathname);
    const row = () => ({ course_key: key, custom_names: { en: state.name }, color_hex: state.color });
    if (path === "/v4/sync/full") {
      state.reads++;
      if (state.refuse) return response.writeHead(400).end("{}");
      return response.end(JSON.stringify({ current_revision: 1, courses: [], course_overrides: [row()],
        assignments: [], assignment_overrides: [] }));
    }
    if (path.endsWith("/preferences") || path === `/v4/sync/courses/${key}/override`) {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString());
      if (path.endsWith("/preferences")) {
        state.preferences.push(body);
        return response.end(JSON.stringify(body));
      }
      state.edits.push(body);
      if (typeof body.custom_name === "string") state.name = body.custom_name;
      if (typeof body.color_hex === "string") state.color = body.color_hex;
      return response.end(JSON.stringify({ ...row(), applied: Object.keys(body) }));
    }
    return other(request, response);
  };
  return { state, respond };
}

async function signIn(page: Page, studentId = fakeStudentId) {
  await page.waitForLoadState();
  await expect(page.evaluate(({ id, password }) => window.tigerDuck.signInToSchool(id, password, true),
    { id: studentId, password: fakePassword })).resolves.toMatchObject({ ok: true });
}

async function pass(page: Page) {
  await page.evaluate(() => window.tigerDuck.requestTigerSync(true));
}

const conflict = (page: Page) => page.evaluate(() => window.tigerDuck.getTigerSyncConflict());
const local = (page: Page) => page.evaluate(async (key) => {
  const course = (await window.tigerDuck.getCourseOverrides())[key];
  return { name: course?.names.en?.value, color: course?.color?.value };
}, key);

// Both launches must use the same test vault, even on Linux without a desktop keyring.
const persistedSessionTest = test.extend({
  desktopOptions: async ({ desktopOptions }, use) => {
    await use({ ...desktopOptions, testKeystore: "available" });
  },
});

persistedSessionTest("legacy course choices wait across restart for Use Server even without a previous field sync", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  const { state, respond } = phone();
  schoolHandler.respond = fakeTimetable("Software Engineering");
  backendHandler.respond = respond;
  await oldProfile(testInfo, { names: false, colors: false });

  for (const restart of [false, true]) {
    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      if (!restart) await signIn(page);
      await expect.poll(() => state.preferences.length).toBeGreaterThan(restart ? 1 : 0);
      await pass(page);
      expect(state.preferences.at(-1)).toMatchObject({ sync_course_names: true, sync_course_colors: true });
      await expect(conflict(page)).resolves.toMatchObject({
        categories: expect.arrayContaining(["sync_course_names", "sync_course_colors"]),
      });
      await pass(page);
      await expect(local(page)).resolves.toEqual({ name: "Desktop", color: "#3164b8" });
      expect(state.edits).toEqual([]);
      if (restart) {
        await page.evaluate(() => window.tigerDuck.resolveTigerSyncConflict(false));
        // The answer can queue a follow-up behind an in-flight launch pass.
        await expect.poll(() => local(page)).toEqual({ name: "Phone", color: null });
        await pass(page);
        await expect(conflict(page)).resolves.toBeUndefined();
        expect(state.edits).toEqual([]);
      }
    }, testInfo, desktopOptions);
  }
});

persistedSessionTest("a saved session retries a disabled name comparison at the same revision and applies Use Local once", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  const { state, respond } = phone();
  schoolHandler.respond = fakeTimetable("Software Engineering");
  backendHandler.respond = respond;
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await signIn(page);
    await pass(page);
  }, testInfo, desktopOptions);

  // The saved session resumes without submitting a fresh sign-in choice.
  await oldProfile(testInfo, { names: false, colors: true });
  state.preferences.length = 0;
  state.reads = 0;
  state.color = "#3164b8";
  state.refuse = true;
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect.poll(() => state.preferences.length).toBeGreaterThan(0);
    expect(state.preferences.at(-1)).toMatchObject({ sync_courses: true, sync_course_names: true });
    for (let attempt = 0; attempt < 2; attempt++) {
      const before = state.reads;
      await page.evaluate(() => window.tigerDuck.requestTigerSync());
      await expect.poll(() => state.reads).toBeGreaterThan(before);
      await pass(page);
      await expect(local(page)).resolves.toEqual({ name: "Desktop", color: "#3164b8" });
      expect(state.edits).toEqual([]);
    }
    state.refuse = false;
    await page.evaluate(() => window.tigerDuck.requestTigerSync());
    await expect.poll(() => conflict(page)).toMatchObject({ categories: ["sync_course_names"] });
    expect(state.edits).toEqual([]);
    await page.evaluate(() => window.tigerDuck.resolveTigerSyncConflict(true));
    await pass(page);
    await expect.poll(() => state.edits).toEqual([expect.objectContaining({ custom_name: "Desktop", locale: "en" })]);
    await pass(page);
    await expect(conflict(page)).resolves.toBeUndefined();
    expect(state.edits).toHaveLength(1);
    expect(state.name).toBe("Desktop");
  }, testInfo, desktopOptions);
});

test("matching legacy colours resume without a conflict, a redundant edit or a repeated full comparison", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  const { state, respond } = phone();
  state.color = "#3164B8";
  schoolHandler.respond = fakeTimetable("Software Engineering");
  backendHandler.respond = respond;
  await oldProfile(testInfo, { names: true, colors: false });
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await signIn(page);
    await expect.poll(() => state.reads).toBeGreaterThan(0);
    await pass(page);
    await expect(local(page)).resolves.toEqual({ name: "Phone", color: "#3164b8" });
    await expect(conflict(page)).resolves.toBeUndefined();
    const reads = state.reads;
    await pass(page);
    expect(state.reads).toBe(reads);
    expect(state.edits).toEqual([]);
  }, testInfo, desktopOptions);
});

test("switching accounts discards an unanswered legacy comparison without sending either old field", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  const second = "B00015991";
  const { state, respond } = phone();
  state.color = "#3164b8";
  schoolHandler.respond = fakeTimetable("Software Engineering", { studentIds: [fakeStudentId, second] });
  backendHandler.respond = respond;
  await oldProfile(testInfo, { names: false, colors: false });
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await signIn(page);
    await pass(page);
    await expect(conflict(page)).resolves.toMatchObject({ categories: ["sync_course_names"] });
    await pass(page);
    expect(state.edits).toEqual([]);
    await page.evaluate(() => window.tigerDuck.signOut());
    state.name = "Second account";
    state.color = "#da5514";
    backendHandler.respond = (request, response) => {
      if (request.url !== "/v4/auth/login") return respond(request, response);
      request.resume();
      response.end(JSON.stringify({ ...fakeTigerDuckSession,
        user: { ...fakeTigerDuckSession.user, id: "second", student_id: second },
      }));
    };
    await signIn(page, second);
    await pass(page);
    await expect(conflict(page)).resolves.toBeUndefined();
    await expect(local(page)).resolves.toEqual({ name: "Second account", color: "#da5514" });
    expect(state.edits).toEqual([]);
  }, testInfo, desktopOptions);
});
