// Bundle from the historical source root as described in README.md.
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
/* global AbortController */
import { mock } from "node:test";
import { LocalCache } from "./src/main/local-cache";
import { ManualCourses, isSavedCourses } from "./src/main/timetable/manual-courses";
import { TigerSyncClient } from "./src/main/tigersync/client";
import { CourseSync, isCourseProgress } from "./src/main/tigersync/courses";

async function replay(upload) {
  const dir = upload ? "uploaded" : "local-only";
  await mkdir(dir); // Each history must start with empty caches.
  const session = { studentId: "FIXTURE-STUDENT" };
  const account = { ...session, isCurrent: () => true, signal: new AbortController().signal };
  const semester = "1232", number = "CS1234567", key = `client:${semester}:${number}`;
  let revision = 0, fullReads = 0, deletes = 0;
  const client = new TigerSyncClient();
  client.request = async (_account, path, options) => {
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
    return { returned_until_revision: revision, has_more: false,
      changes: [{ entity_type: upload ? "course" : "assignment", operation: "upsert" }] };
  };
  const manual = new ManualCourses(new LocalCache(`${dir}/manually-added.json`, isSavedCourses), client, () => session);
  const courses = new CourseSync(client, {}, { update() {}, read: () => ({}) }, manual,
    new LocalCache(`${dir}/courses.json`, isCourseProgress));
  const sync = () => courses.sync({ session, account, reenabled: [] },
    { cloud_sync_enabled: true, sync_courses: true }, () => {});
  mock.timers.enable({ apis: ["Date"], now: Date.UTC(2025, 0, 1) });
  await sync();
  mock.timers.tick(1000);
  await manual.hide(session, semester, number, true, upload);
  if (upload) await sync();
  mock.timers.tick(1000);
  revision++;
  await sync();
  mock.timers.reset();
  assert.equal(deletes, upload ? 1 : 0);
  assert.equal(fullReads, upload ? 2 : 1);
}

await replay(true);
await replay(false);
for (const file of ["manually-added.json", "courses.json"]) {
  assert.deepEqual(await readFile(`uploaded/${file}`), await readFile(`local-only/${file}`));
}
