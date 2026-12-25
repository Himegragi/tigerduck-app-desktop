// Bundle from the historical source root as described in README.md.
import { resolve } from "node:path";
import process from "node:process";
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { TigerSyncCoordinator } from "./src/main/tigersync/coordinator";
import { TigerSyncSettings, isTigerSyncPreferences } from "./src/main/tigersync/settings";
import { syncEnabled } from "./src/shared/tigersync";
import { mock } from "node:test";
import { LocalCache } from "./src/main/local-cache";
import { ManualCourses, isSavedCourses } from "./src/main/timetable/manual-courses";
import { TigerSyncClient } from "./src/main/tigersync/client";
import { CourseSync, isCourseProgress } from "./src/main/tigersync/courses";

async function replay(upload) {
  const dir = upload ? "uploaded" : "local-only";
  await mkdir(dir); // Each history must start with empty caches.
  const session = { studentId: "FIXTURE-STUDENT", connection: { moodleToken: "fixture" } };
  const isCurrent = () => true;
  const semester = "1232", number = "CS1234567", key = `client:${semester}:${number}`;
  let revision = 0, fullReads = 0, incrementalReads = 0, deletes = 0;
  const registeredRoster = [];
  const client = new TigerSyncClient();
  client.request = async (_account, path, options) => {
    if (options?.method === "PATCH") {
      assert.equal(path("fixture-device"), "/devices/fixture-device/preferences");
      const preferences = options.body();
      assert.equal(preferences.sync_course_names, true);
      registeredRoster.push(preferences.sync_courses);
      return {};
    }
    if (options?.method === "DELETE") {
      assert.equal(path("fixture-device"), `/sync/courses/${encodeURIComponent(key)}?age_ms=0&kind=hide`);
      deletes++;
      return {};
    }
    if (path === "/sync/full") {
      fullReads++;
      return { current_revision: revision, courses: [], course_overrides: [],
        course_tombstones: !upload || deletes ? [{ course_key: key, kind: "hide" }] : [] };
    }
    if (path === "/sync/revision") return { revision };
    assert.equal(path, "/sync?since_revision=0&limit=100");
    assert.equal(revision, 1);
    incrementalReads++;
    return { returned_until_revision: revision, has_more: false,
      changes: [{ entity_type: upload ? "course" : "assignment", operation: "upsert" }] };
  };
  const manual = new ManualCourses(new LocalCache(`${dir}/manually-added.json`, isSavedCourses), client, () => session);
  const courses = new CourseSync(client, {}, { update() {}, read: () => ({}) }, manual,
    new LocalCache(`${dir}/courses.json`, isCourseProgress));
  const settings = new TigerSyncSettings(new LocalCache(`${dir}/settings.json`, isTigerSyncPreferences));
  let close;
  const coordinator = new TigerSyncCoordinator(
    { onAllClosed(callback) { close = callback; }, broadcast() {} },
    { getSession: () => session }, { resume() {} }, client, settings, courses, { resetConflict() {} },
    { registered() {}, async track(_name, pass) { assert.deepEqual(await pass(), []); } }, () => false,
  );
  mock.timers.enable({ apis: ["Date"], now: Date.UTC(2025, 0, 1) });
  try {
    await settings.change(session.studentId, { sync_assignments: false, sync_course_colors: false }, isCurrent);
    await coordinator.request();
    mock.timers.tick(1000);
    if (!upload) {
      await settings.change(session.studentId, { sync_courses: false }, isCurrent);
      await coordinator.request();
    }
    const { value } = await settings.read(session.studentId, isCurrent);
    await manual.hide(session, semester, number, true, syncEnabled(value, "sync_courses"));
    await coordinator.request();
    mock.timers.tick(1000);
    revision++;
    await coordinator.request();
  } finally {
    close();
    mock.timers.reset();
  }
  assert.deepEqual(registeredRoster, upload ? [true] : [true, false]);
  assert.equal(deletes, upload ? 1 : 0);
  assert.equal(incrementalReads, 1);
  assert.equal(fullReads, upload ? 2 : 1);
}

const fixtureDirectory = resolve(process.argv[2]);
await replay(true);
await replay(false);
for (const file of ["manually-added.json", "courses.json"]) {
  const expected = await readFile(resolve(fixtureDirectory, file));
  for (const history of ["uploaded", "local-only"]) {
    assert.deepEqual(await readFile(`${history}/${file}`), expected, `${history}/${file}`);
  }
}
