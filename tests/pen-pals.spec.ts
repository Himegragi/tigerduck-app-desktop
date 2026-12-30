import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { text } from "node:stream/consumers";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/network";
import { desktopProfilePath, withDesktop } from "./fixtures/electron";
import { fakeStudentId, fakeTigerDuckSession } from "./fixtures/school-login";
import { withTeachingTerm } from "./fixtures/course-changes";
import { fakeEmptyTigerSync } from "./fixtures/tigersync";
import { signOutButton } from "./fixtures/settings";
import { signInToSchool } from "./fixtures/sign-in";
import { fakeTimetable } from "./fixtures/timetable";
import { switchAwayAndBack } from "./fixtures/window-return";

test.use({ systemLanguages: ["en-US"] });

const pennyId = "0b6f2b0e-52c7-4b0c-9e0f-6a1f4c1d2e3f";
const hanaId = "1c7a3c1f-63d8-4c1d-af10-7b2a5d2e3f40";

interface ListedPenPal {
  id: string;
  student_id: string;
  name: string;
  paused?: boolean;
  paused_by?: string | null;
  allows_live?: boolean;
  class_table_version?: string;
  /** Serves this row with a wrongly typed `allows_me.live_class_table` (a string, not a boolean). */
  allows_me_wrong_type?: boolean;
}

interface PenPalBackend {
  list: ListedPenPal[];
  etag: string;
  tables: Record<string, { version: string; courses: { course_no: string; color: string | null }[] }>;
  requests: { method?: string; url: string; ifNoneMatch?: string }[];
  end?: () => Promise<number | "offline" | "gone">;
  gateClassTable?: Promise<void>;
  releaseGate?: () => void;
  /** Pairings whose class table answers 200 with a JSON array instead of the table object. */
  malformedClassTables?: string[];
  terms?: Record<string, { semester: string; courses: { course_no: string; color: string | null }[] }[]>;
  changeRequests: { term: string; courses: string[]; version?: string; kinds?: string[] }[];
  changes: { id: number; course_no: string; kind: string; room?: string; periods?: string[] | null;
    class_days?: string[] | null }[];
  changeVersion: string;
  gateChanges?: Promise<void>;
  changeStarted?: () => void;
}

function listedPenPal(entry: ListedPenPal) {
  return {
    id: entry.id,
    student_id: entry.student_id,
    name: entry.name,
    paired_at: "2026-12-09T01:45:00.000Z",
    allows_me: entry.allows_me_wrong_type ? {
      live_class_table: "yes",
      clubs: false,
      assignments: false,
    } : {
      live_class_table: entry.allows_live ?? true,
      clubs: false,
      assignments: false,
    },
    i_allow: { live_class_table: true, clubs: false, assignments: false },
    paused: entry.paused ?? false,
    paused_by: entry.paused_by ?? null,
    versions: {
      class_table: entry.class_table_version ?? "a1",
      clubs: "0",
      assignments: "0",
    },
  };
}

function penPalBackend(state: PenPalBackend) {
  return fakeEmptyTigerSync({}, (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const record = () => state.requests.push({
      method: request.method,
      url: url.pathname,
      ifNoneMatch: request.headers["if-none-match"],
    });
    const json = (value: unknown, etag?: string) => {
      request.resume();
      response.writeHead(200, {
        "content-type": "application/json",
        ...(etag ? { etag } : {}),
      }).end(JSON.stringify(value));
    };
    if (url.pathname === "/v4/pen-pals") {
      record();
      if (request.headers["if-none-match"] === state.etag) {
        request.resume();
        return response.writeHead(304).end();
      }
      return json({
        pen_pals: state.list.map(listedPenPal),
        last_sharing_device: true,
        version: state.etag,
      }, state.etag);
    }
    if (request.method === "DELETE" && url.pathname === `/v4/pen-pals/${pennyId}` && state.end) {
      record();
      request.resume();
      void state.end().then(status => {
        if (status === "offline") return response.destroy();
        if (status === 204 || status === "gone") {
          state.list = state.list.filter(row => row.id !== pennyId);
          state.etag = '"ended"';
          if (status === "gone") {
            response.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ error: "pen_pal_not_found" }));
          } else response.writeHead(204).end();
        } else {
          response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ error: "failed" }));
        }
      });
      return;
    }
    const table = url.pathname.match(/^\/v4\/pen-pals\/([^/]+)\/class-table$/);
    if (table) {
      record();
      const held = state.tables[table[1]];
      if (!held) {
        request.resume();
        return response.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ error: "pen_pal_not_found" }));
      }
      if (state.malformedClassTables?.includes(table[1])) return json([{ unexpected: "array" }]);
      const answer = () => json({
        terms: state.terms?.[table[1]] ?? [{ semester: "1151", courses: held.courses }],
        version: held.version,
      });
      if (state.gateClassTable) {
        request.resume();
        void state.gateClassTable.then(answer).catch(() => {});
        return;
      }
      return answer();
    }
    if (url.pathname === "/v4/calendar/course-changes") {
      void (async () => {
        const body = JSON.parse(await text(request)) as { term: string; courses: string[]; version?: string;
          kinds?: string[] };
        state.changeRequests.push({ term: body.term, courses: body.courses, version: body.version, kinds: body.kinds });
        state.changeStarted?.();
        if (state.gateChanges) await state.gateChanges;
        if (body.version === state.changeVersion) {
          response.writeHead(200, { "content-type": "application/json" })
            .end(JSON.stringify({ version: state.changeVersion, unchanged: true }));
          return;
        }
        const wanted = new Set(body.courses);
        response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
          term: body.term, version: state.changeVersion, unchanged: false,
          changes: state.changes.filter(change => wanted.has(change.course_no)),
        }));
      })().catch(() => response.destroy());
      return;
    }
    if (url.pathname.startsWith("/v4/pen-pals/")) {
      record();
      request.resume();
      return response.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ error: "pen_pal_not_found" }));
    }
    request.resume();
    response.writeHead(404).end();
  });
}

function twoPenPalBackend(): PenPalBackend {
  return {
    list: [
      { id: pennyId, student_id: "B20000001", name: "Penny" },
      { id: hanaId, student_id: "B20000002", name: "Hana" },
    ],
    etag: '"v1"',
    tables: {
      [pennyId]: {
        version: "a1",
        courses: [
          { course_no: "CS1010001", color: "#D35400" },
          { course_no: "MA1010001", color: null },
        ],
      },
      [hanaId]: {
        version: "b1",
        courses: [{ course_no: "CS1020001", color: "#2ECC71" }],
      },
    },
    requests: [],
    changeRequests: [],
    changes: [],
    changeVersion: "cc1",
  };
}

function schoolWithPenPalCourses(studentIds?: string[]) {
  return fakeTimetable("Software Engineering", {
    studentIds,
    importedCourse: (_semester, courseNo) => ({
      CourseName: courseNo === "CS1010001" ? "Penny Algorithms" : `${courseNo} Lecture`,
      // Distinct slots, so a room change is not masked by the overlapping-block rule.
      Node: courseNo === "MA1010001" ? "T2" : courseNo === "CS1020001" ? "W3" : "M1",
      ClassRoomNo: "IB-405",
      CreditPoint: 3,
    }),
  });
}

async function choosePerson(page: Page, name: string) {
  await page.getByRole("button", { name: "Switch class table" }).click();
  await page.getByRole("menuitemradio", { name, exact: true }).click();
}

async function requestSync(page: Page) {
  await page.evaluate(() => window.tigerDuck.requestTigerSync());
}

async function openPenny(page: Page) {
  await expect(await signInToSchool(page)).toHaveCount(0);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.evaluate(() => window.tigerDuck.requestTigerSync(true));
  await choosePerson(page, "Penny");
  await expect(page.getByRole("button", { name: /Penny Algorithms.*IB-405/ }).first()).toBeVisible();
}

async function askToEnd(page: Page, nickname = "Penny") {
  await page.getByRole("button", { name: "More actions" }).click();
  await expect(page.getByRole("menuitem", { name: "Remove pen pal" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Remove pen pal" }).click();
  const dialog = page.getByRole("alertdialog", { name: `Remove pen pal ${nickname}?`, exact: true });
  await expect(dialog).toContainText("You and they will no longer see each other's class tables.");
  return dialog;
}

test("cancelling pen pal removal keeps the private nickname and sends no delete", async ({
  page, schoolHandler, backendHandler,
}) => {
  const state = twoPenPalBackend();
  backendHandler.respond = penPalBackend(state);
  schoolHandler.respond = schoolWithPenPalCourses();
  await openPenny(page);
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await page.getByRole("dialog").getByRole("textbox").fill("Study buddy");
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  const dialog = await askToEnd(page, "Study buddy");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: "Switch class table" })).toHaveText("Study buddy");
  expect(state.requests.filter(r => r.method === "DELETE")).toEqual([]);
});

test("confirmed pen pal removal waits for one DELETE and closes the other student's details on sync", async ({
  page, schoolHandler, backendHandler, desktopOptions,
}, testInfo) => {
  const state = twoPenPalBackend();
  const peer = twoPenPalBackend();
  peer.list = [{ id: pennyId, student_id: fakeStudentId, name: "Robin" }];
  peer.tables[pennyId].courses = [{ course_no: "CS1030001", color: null }];
  const confirmation = Promise.withResolvers<void>();
  state.end = async () => {
    await confirmation.promise;
    peer.list = [];
    peer.etag = '"ended"';
    return 204;
  };
  const robin = penPalBackend(state);
  const penny = penPalBackend(peer);
  const otherId = state.list[0].student_id;
  backendHandler.respond = async (req, res) => {
    if (req.url === "/v4/auth/login") {
      const { student_id } = JSON.parse(await text(req));
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
        ...fakeTigerDuckSession, access_token: student_id, user: { ...fakeTigerDuckSession.user, student_id },
      }));
      return;
    }
    return req.headers.authorization === `Bearer ${otherId}` ? penny(req, res) : robin(req, res);
  };
  schoolHandler.respond = schoolWithPenPalCourses([fakeStudentId, otherId]);
  await openPenny(page);
  await withDesktop(async app => {
    const other = await app.firstWindow();
    await expect(await signInToSchool(other, { studentId: otherId })).toHaveCount(0);
    await other.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
    await other.evaluate(() => window.tigerDuck.requestTigerSync(true));
    await choosePerson(other, "Robin");
    await other.getByRole("button", { name: /CS1030001 Lecture.*IB-405/ }).first().click();
    await expect(other.locator(".course-detail-panel")).toContainText("CS1030001 Lecture");
    const dialog = await askToEnd(page);
    const remove = dialog.getByRole("button", { name: "Remove", exact: true });
    const deletes = () => state.requests.filter(r => r.method === "DELETE").map(r => r.url);
    const more = page.getByRole("button", { name: "More actions" });
    const end = page.getByRole("menuitem", { name: "Remove pen pal" });
    try {
      await remove.click();
      await expect.poll(deletes).toEqual([`/v4/pen-pals/${pennyId}`]);
      await expect(dialog).toBeHidden();
      await expect(page.locator("table")).toContainText("Penny Algorithms");
      await choosePerson(page, "Hana");
      await more.click();
      await expect(page.getByRole("menuitem", { name: "Rename" })).toBeEnabled();
      await expect(end).toBeDisabled();
      await page.keyboard.press("Escape");
      await page.getByRole("navigation").getByRole("button", { name: "More", exact: true }).click();
      await page.getByRole("main").getByRole("button", { name: "Class table", exact: true }).click();
      await choosePerson(page, "Penny");
      await more.click();
      await expect(end).toBeDisabled();
      await expect(page.getByRole("menuitem", { name: "Rename" })).toBeEnabled();
      await page.keyboard.press("End");
      await expect(end).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(dialog).toBeHidden();
      await page.keyboard.press("Escape");
      expect(deletes()).toEqual([`/v4/pen-pals/${pennyId}`]);
    } finally {
      confirmation.resolve();
    }
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("button", { name: /Penny Algorithms/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Switch class table" })).toHaveText(fakeStudentId);
    await requestSync(other);
    await expect(other.locator(".course-detail-panel")).toHaveCount(0);
    await expect(other.getByRole("button", { name: "Switch class table" })).toHaveCount(0);
    await requestSync(page);
    await choosePerson(page, "Hana");
    await more.click();
    await expect(end).toBeEnabled();
    expect(deletes()).toEqual([`/v4/pen-pals/${pennyId}`]);
    expect(peer.requests.every(r => r.method === "GET")).toBe(true);
  }, testInfo, { ...desktopOptions, profileName: "peer" });
});

// Every TigerSync request gives up after 8 s, so each of these does one thing while the removal is held.
const whileRemoving = [
  { can: "rename another pen pal", held: ["Alex", "Lab partner", "Penny"], answered: ["Alex", "Lab partner"],
    async act(page: Page) {
      await choosePerson(page, "Hana");
      await page.getByRole("button", { name: "More actions" }).click();
      await page.getByRole("menuitem", { name: "Rename" }).click();
      const rename = page.getByRole("dialog");
      await rename.getByRole("textbox").fill("Lab partner");
      await rename.getByRole("button", { name: "Save" }).click();
      await expect(page.getByRole("button", { name: "Switch class table" })).toHaveText("Lab partner");
    } },
  { can: "remove a local copy", held: ["Hana", "Penny"], answered: ["Hana"],
    async act(page: Page) {
      await choosePerson(page, "Alex");
      await page.getByRole("button", { name: "More actions" }).click();
      await page.getByRole("menuitem", { name: "Remove class table", exact: true }).click();
      await page.getByRole("alertdialog", { name: "Remove class table Alex?", exact: true })
        .getByRole("button", { name: "Remove", exact: true }).click();
    } },
];
for (const { can, held, answered, act } of whileRemoving) {
  test(`a held pen pal removal still lets the student ${can}`, async ({
    page, schoolHandler, backendHandler,
  }) => {
    const state = twoPenPalBackend();
    const confirmation = Promise.withResolvers<void>();
    state.end = async () => {
      await confirmation.promise;
      return 204;
    };
    backendHandler.respond = penPalBackend(state);
    schoolHandler.respond = schoolWithPenPalCourses();
    await openPenny(page);
    await importCopy(page, "Alex");
    await choosePerson(page, "Penny");
    const dialog = await askToEnd(page);
    const sent = () => state.requests.filter(r => r.method !== "GET").map(r => `${r.method} ${r.url}`);
    const nicknames = () => page.evaluate(async () =>
      (await window.tigerDuck.getImportedTimetables()).map(person => person.nickname).sort());
    try {
      await dialog.getByRole("button", { name: "Remove", exact: true }).click();
      await expect.poll(sent).toEqual([`DELETE /v4/pen-pals/${pennyId}`]);
      await act(page);
      // Done, with Penny still there: the removal has not been answered.
      await expect.poll(nicknames).toEqual(held);
      await page.getByRole("button", { name: "Switch class table" }).click();
      const people = page.getByRole("menuitemradio");
      await expect(people).toHaveCount(1 + held.length);
      for (const name of held) await expect(people.and(page.getByRole("menuitemradio", { name, exact: true }))).toBeVisible();
      await page.getByRole("menuitemradio", { name: "Penny", exact: true }).click();
      await page.getByRole("button", { name: "More actions" }).click();
      await expect(page.getByRole("menuitem", { name: "Remove pen pal" })).toBeDisabled();
      await page.keyboard.press("Escape");
    } finally {
      confirmation.resolve();
    }
    await expect.poll(nicknames).toEqual(answered);
    expect(sent()).toEqual([`DELETE /v4/pen-pals/${pennyId}`]);
  });
}

test("pen pal removal can be retried after a refusal and an unconfirmed answer without repeating success", async ({
  page, schoolHandler, backendHandler,
}) => {
  const state = twoPenPalBackend();
  const refusal = Promise.withResolvers<number>();
  const replies = [refusal.promise, 200, 204];
  state.end = async () => replies.shift() ?? 500;
  backendHandler.respond = penPalBackend(state);
  schoolHandler.respond = schoolWithPenPalCourses();
  await openPenny(page);
  const switcher = page.getByRole("button", { name: "Switch class table" });
  for (let attempt = 1; attempt <= 2; attempt++) {
    const dialog = await askToEnd(page);
    await dialog.getByRole("button", { name: "Remove", exact: true }).click();
    if (attempt === 1) {
      const end = page.getByRole("menuitem", { name: "Remove pen pal" });
      try {
        await expect.poll(() => state.requests.filter(r => r.method === "DELETE")).toHaveLength(1);
        await page.getByRole("navigation").getByRole("button", { name: "More", exact: true }).click();
        await page.getByRole("main").getByRole("button", { name: "Class table", exact: true }).click();
        await choosePerson(page, "Hana");
        await page.getByRole("button", { name: "More actions" }).click();
        await expect(switcher).toHaveText("Hana");
        await expect(end).toBeDisabled();
      } finally {
        refusal.resolve(500);
      }
      await expect(end).toBeEnabled();
      await expect(page.getByRole("alertdialog")).toBeHidden();
      await page.keyboard.press("Escape");
      await expect(switcher).toHaveText("Hana");
      await choosePerson(page, "Penny");
    }
    const failure = page.getByRole("alertdialog", { name: "Couldn't remove the pen pal" });
    await expect(failure).toBeVisible();
    await failure.getByRole("button", { name: "Got it" }).click();
    await expect(switcher).toHaveText("Penny");
    await expect(page.getByRole("button", { name: /Penny Algorithms/ }).first()).toBeVisible();
    expect(state.requests.filter(r => r.method === "DELETE")).toHaveLength(attempt);
  }
  const retry = await askToEnd(page);
  await retry.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(switcher).toHaveText(fakeStudentId);
  await page.evaluate(() => window.tigerDuck.requestTigerSync(true));
  await requestSync(page);
  expect(state.requests.filter(r => r.method === "DELETE")).toHaveLength(3);
  expect((await page.evaluate(() => window.tigerDuck.getImportedTimetables())).map(p => p.nickname)).toEqual(["Hana"]);
});

test("removal waits for writable recovery storage and sends only one DELETE after retry", async ({
  desktop, page, schoolHandler, backendHandler,
}, testInfo) => {
  const state = twoPenPalBackend();
  state.end = async () => 204;
  backendHandler.respond = penPalBackend(state);
  schoolHandler.respond = schoolWithPenPalCourses();
  await openPenny(page);
  const directory = desktopProfilePath(testInfo, "feature-cache", "personal", "timetable");
  const disk = await desktop.evaluateHandle((_, directory) => {
    const fs = process.getBuiltinModule("node:fs/promises") as typeof import("node:fs/promises");
    const rename = fs.rename;
    fs.rename = async (from, to) => {
      if (String(to).startsWith(directory)) throw Object.assign(new Error("Locked"), { code: "EPERM" });
      return rename(from, to);
    };
    return () => { fs.rename = rename; };
  }, directory);
  const id = await page.evaluate(async () => (await window.tigerDuck.getImportedTimetables())
    .find(p => p.nickname === "Penny")!.id);
  const remove = () => page.evaluate(id => window.tigerDuck.endPenPal(id), id);
  const deletes = () => state.requests.filter(r => r.method === "DELETE");
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await remove().then(() => "accepted", () => "rejected");
    expect(deletes()).toHaveLength(0);
    expect(result).toBe("rejected");
    await expect(page.getByRole("button", { name: "Switch class table" })).toHaveText("Penny");
  }
  await disk.evaluate(unlock => unlock());
  await remove();
  await page.evaluate(() => window.tigerDuck.requestTigerSync(true));
  await requestSync(page);
  expect(deletes()).toHaveLength(1);
  await expect(page.getByRole("button", { name: "Switch class table" })).toHaveText(fakeStudentId);
});

test("a paused pen pal stays paired offline, resumes and can already be gone when removal is retried", async ({
  page, schoolHandler, backendHandler,
}) => {
  const state = twoPenPalBackend();
  state.end = async () => "offline";
  backendHandler.respond = penPalBackend(state);
  schoolHandler.respond = schoolWithPenPalCourses();
  await openPenny(page);
  const switcher = page.getByRole("button", { name: "Switch class table" });
  for (const paused of [true, false]) {
    state.list[0].paused = paused;
    state.list[0].paused_by = paused ? "them" : null;
    state.etag = paused ? '"paused"' : '"resumed"';
    await requestSync(page);
    await switcher.click();
    const penny = page.getByRole("menuitemradio", { name: "Penny" });
    await expect(penny.locator("[data-pen-pal-mark='paused']")).toHaveCount(paused ? 1 : 0);
    await penny.click();
    const dialog = await askToEnd(page);
    await dialog.getByRole("button", { name: "Remove", exact: true }).click();
    const failure = page.getByRole("alertdialog", { name: "Unable to connect. Please check your network connection." });
    await expect(failure).toBeVisible();
    await failure.getByRole("button", { name: "Got it" }).click();
    await expect(switcher).toHaveText("Penny");
  }
  state.end = async () => "gone";
  const confirm = await askToEnd(page);
  await confirm.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(switcher).toHaveText(fakeStudentId);
  await page.evaluate(() => window.tigerDuck.requestTigerSync(true));
  await requestSync(page);
  expect(state.requests.filter(r => r.method === "DELETE")).toHaveLength(3);
  await choosePerson(page, "Hana");
});

const restartTest = test.extend({
  desktopOptions: async ({ desktopOptions }, use) => {
    await use({ ...desktopOptions, testKeystore: "available" });
  },
});

for (const answer of [500, "offline"] as const) {
  restartTest(`an unsuccessful removal (${answer}) keeps the pairing on an offline restart`, async ({
    desktop, page, desktopOptions, schoolHandler, backendHandler,
  }, testInfo) => {
    const state = twoPenPalBackend();
    state.end = async () => answer;
    const backend = penPalBackend(state);
    backendHandler.respond = backend;
    schoolHandler.respond = schoolWithPenPalCourses();
    await openPenny(page);
    const before = await page.evaluate(() => window.tigerDuck.getImportedTimetables());
    const dialog = await askToEnd(page);
    await dialog.getByRole("button", { name: "Remove", exact: true }).click();
    const name = answer === 500 ? "Couldn't remove the pen pal" : "Unable to connect. Please check your network connection.";
    await expect(page.getByRole("alertdialog", { name })).toBeVisible();
    await desktop.close();
    backendHandler.respond = (req, res) => req.url?.startsWith("/v4/pen-pals") ? req.destroy() : backend(req, res);
    await withDesktop(async app => {
      const reopened = await app.firstWindow();
      await reopened.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
      expect(await reopened.evaluate(() => window.tigerDuck.getImportedTimetables())).toEqual(before);
      expect(state.requests.filter(r => r.method === "DELETE")).toHaveLength(1);
    }, testInfo, desktopOptions);
  });
}

const locks = ["once", "until restart", "alongside pending removals"];
for (const lock of locks) restartTest(`a confirmed removal survives a cache locked ${lock}`, async ({
  desktop, page, desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  const state = twoPenPalBackend();
  state.list[1].class_table_version = state.tables[hanaId].version;
  const backend = penPalBackend(state);
  backendHandler.respond = backend;
  schoolHandler.respond = schoolWithPenPalCourses();
  await openPenny(page);
  await importCopy(page, "Penny");
  await page.getByRole("button", { name: "Switch class table" }).click();
  await page.getByRole("menuitemradio", { name: "Penny", checked: false }).click();
  await expect(page.getByRole("button", { name: /Penny Algorithms/ }).first()).toBeVisible();
  const before = await page.evaluate(() => window.tigerDuck.getImportedTimetables());
  const remaining = before.filter(p => p.penPal?.pairingId !== pennyId);
  expect(remaining.map(p => p.nickname).sort()).toEqual(["Hana", "Penny"]);
  const file = desktopProfilePath(testInfo, "feature-cache", "personal", "timetable", "imported.json");
  const pending = resolve(file, "../pending-removals.json");
  state.end = async () => {
    await desktop.evaluate(({ app }, { file, pending, lock }) => {
      const fs = process.getBuiltinModule("node:fs/promises") as typeof import("node:fs/promises");
      const rename = fs.rename;
      let failures = 0;
      fs.rename = async (from, to) => {
        if (to !== file && !(lock === "alongside pending removals" && to === pending)) return rename(from, to);
        if (lock === "once") fs.rename = rename;
        if (to === pending) Reflect.set(app, "pendingLocked", true);
        Reflect.set(app, "interruptedReplacements", ++failures);
        throw Object.assign(new Error("Cache temporarily locked"), { code: "EPERM" });
      };
    }, { file, pending, lock });
    return 204;
  };
  // A fresh list must be requested, but the student need not wait for it to see the result.
  const refresh = Promise.withResolvers<void>();
  const validators: (string | undefined)[] = [];
  backendHandler.respond = async (req, res) => {
    if (req.url === "/v4/pen-pals" && state.list.length === 1) {
      validators.push(req.headers["if-none-match"]);
      await refresh.promise;
    }
    return backend(req, res);
  };
  try {
    const dialog = await askToEnd(page);
    await dialog.getByRole("button", { name: "Remove", exact: true }).click();
    const failures = () => desktop.evaluate(({ app }) => Reflect.get(app, "interruptedReplacements") ?? 0);
    await expect.poll(failures).toBeGreaterThan(0);
    expect(state.list.map(p => p.id)).toEqual([hanaId]);
    await expect(page.getByRole("button", { name: "Switch class table" })).toHaveText(fakeStudentId);
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    expect(await page.evaluate(() => window.tigerDuck.getImportedTimetables())).toEqual(remaining);
    expect(JSON.parse(readFileSync(file, "utf8")).data.people).toEqual(lock === "once" ? remaining : before);
    await expect.poll(() => validators.length).toBeGreaterThan(0);
    expect(validators[0]).toBeUndefined();
    if (lock !== "once") expect(await failures()).toBeGreaterThanOrEqual(2);
    if (lock === "alongside pending removals")
      expect(await desktop.evaluate(({ app }) => Reflect.get(app, "pendingLocked"))).toBe(true);
  } finally {
    refresh.resolve();
  }
  await page.evaluate(() => window.tigerDuck.requestTigerSync(true));
  await desktop.close();
  backendHandler.respond = (req, res) => req.url?.startsWith("/v4/pen-pals") ? req.destroy() : backend(req, res);
  await withDesktop(async app => {
    const reopened = await app.firstWindow();
    await reopened.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
    expect(await reopened.evaluate(() => window.tigerDuck.getImportedTimetables())).toEqual(remaining);
    expect(JSON.parse(readFileSync(file, "utf8")).data.people).toEqual(remaining);
    backendHandler.respond = backend;
    await reopened.evaluate(() => window.tigerDuck.requestTigerSync(true));
    await requestSync(reopened);
    const next = state.requests.length;
    await requestSync(reopened);
    expect(state.requests.slice(next)).toContainEqual({ method: "GET", url: "/v4/pen-pals", ifNoneMatch: state.etag });
    expect(await reopened.evaluate(() => window.tigerDuck.getImportedTimetables())).toEqual(remaining);
    expect(state.requests.filter(r => r.method === "DELETE")).toHaveLength(1);
  }, testInfo, desktopOptions);
});

for (const { name, locked, cleanupLocked } of [
  { name: "an interrupted removal keeps the original table for a fresh list to restore without another DELETE" },
  { name: "the first list restores an interrupted removal when the cache unlocks during the request", locked: true },
  { name: "a later sync retries interrupted removal cleanup before an offline restart", locked: true, cleanupLocked: true },
  { name: "an isolated cleanup lock retries twice and clears the interrupted removal once", cleanupLocked: true },
]) restartTest(name, async ({
  page, desktop, desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  const state = twoPenPalBackend();
  for (const row of state.list) row.class_table_version = state.tables[row.id].version;
  const reply = Promise.withResolvers<number>();
  state.end = () => reply.promise;
  const backend = penPalBackend(state);
  backendHandler.respond = backend;
  schoolHandler.respond = schoolWithPenPalCourses();
  await openPenny(page);
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await page.getByRole("dialog").getByRole("textbox").fill("Study buddy");
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("button", { name: "Switch class table" })).toHaveText("Study buddy");
  const people = await page.evaluate(() => window.tigerDuck.getImportedTimetables());
  const penny = people.find(p => p.penPal?.pairingId === pennyId)!;
  const deletes = () => state.requests.filter(r => r.method === "DELETE");
  try {
    const dialog = await askToEnd(page, "Study buddy");
    await dialog.getByRole("button", { name: "Remove", exact: true }).click();
    await expect.poll(deletes).toHaveLength(1);
    expect(await page.evaluate(() => window.tigerDuck.getImportedTimetables())).toContainEqual(penny);
    await desktop.close();
  } finally {
    reply.resolve(500);
  }
  const offline: typeof backend = (req, res) =>
    req.method === "GET" && req.url?.startsWith("/v4/pen-pals") ? req.destroy() : backend(req, res);
  backendHandler.respond = offline;
  await withDesktop(async app => {
    const file = desktopProfilePath(testInfo, "feature-cache", "personal", "timetable", "imported.json");
    const unlock = locked && await app.evaluateHandle((_, file) => {
      const fs = process.getBuiltinModule("node:fs/promises") as typeof import("node:fs/promises");
      const rename = fs.rename;
      let failures = 0;
      fs.rename = async (from, to) => {
        if (to !== file) return rename(from, to);
        failures++;
        throw Object.assign(new Error("Cache temporarily locked"), { code: "EPERM" });
      };
      return () => {
        fs.rename = rename;
        return failures;
      };
    }, file);
    const cleanup = cleanupLocked && await app.evaluateHandle((_, file) => {
      const fs = process.getBuiltinModule("node:fs/promises") as typeof import("node:fs/promises");
      const rm = fs.rm;
      let failures = 0;
      let successes = 0;
      let locked = true;
      fs.rm = async (path, options) => {
        if (path !== file) return rm(path, options);
        if (locked) {
          failures++;
          throw Object.assign(new Error("Pending removals temporarily locked"), { code: "EPERM" });
        }
        await rm(path, options);
        successes++;
      };
      return {
        unlock: () => { locked = false; },
        counts: () => ({ failures, successes }),
      };
    }, desktopProfilePath(testInfo, "feature-cache", "personal", "timetable", "pending-removals.json"));
    const reopened = await app.firstWindow();
    await reopened.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
    const entries = () => reopened.evaluate(() => window.tigerDuck.getImportedTimetables());
    expect(await entries()).toEqual(people.filter(p => p.id !== penny.id));
    await reopened.evaluate(() => window.tigerDuck.requestTigerSync(true));
    // The server still lists Penny, with the same ETag. The cached courses must survive
    // even if the individual table cannot be read again.
    const next = state.requests.length;
    state.malformedClassTables = [pennyId];
    let failures = 0;
    backendHandler.respond = async (req, res) => {
      if (unlock && req.url === "/v4/pen-pals") failures = await unlock.evaluate(release => release());
      return backend(req, res);
    };
    await requestSync(reopened);
    if (locked) expect(failures).toBeGreaterThanOrEqual(2);
    expect(state.requests.slice(next).filter(r => r.url === "/v4/pen-pals"))
      .toEqual([{ method: "GET", url: "/v4/pen-pals", ifNoneMatch: undefined }]);
    expect(await entries()).toEqual(expect.arrayContaining(people));
    if (cleanup) {
      const counts = () => cleanup.evaluate(probe => probe.counts());
      const first = await counts();
      expect(first.failures).toBeGreaterThan(0);
      expect(first.successes).toBe(0);
      await requestSync(reopened);
      const second = await counts();
      expect(second.failures).toBeGreaterThan(first.failures);
      expect(second.successes).toBe(0);
      await cleanup.evaluate(probe => probe.unlock());
      const restored = await reopened.evaluate(() => Promise.all([
        window.tigerDuck.getImportedTimetables(),
        window.tigerDuck.getImportedTimetables(),
        window.tigerDuck.getImportedTimetables(),
      ]));
      for (const entries of restored) expect(entries).toEqual(expect.arrayContaining(people));
      expect(await counts()).toEqual({ failures: second.failures, successes: 1 });
      await requestSync(reopened);
      expect(await counts()).toEqual({ failures: second.failures, successes: 1 });
      const following = state.requests.length;
      await requestSync(reopened);
      expect(state.requests.slice(following)).toContainEqual({
        method: "GET", url: "/v4/pen-pals", ifNoneMatch: state.etag,
      });
      expect(await counts()).toEqual({ failures: second.failures, successes: 1 });
    }
    expect(await entries()).toEqual(expect.arrayContaining(people));
    await choosePerson(reopened, "Study buddy");
    await expect(reopened.getByRole("button", { name: /Penny Algorithms/ }).first()).toBeVisible();
    expect(deletes()).toHaveLength(1);
  }, testInfo, desktopOptions);
  backendHandler.respond = offline;
  await withDesktop(async app => {
    const reopened = await app.firstWindow();
    await reopened.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
    const entries = () => reopened.evaluate(() => window.tigerDuck.getImportedTimetables());
    expect(await entries()).toEqual(expect.arrayContaining(people));
    await choosePerson(reopened, "Study buddy");
    await expect(reopened.getByRole("button", { name: /Penny Algorithms/ }).first()).toBeVisible();
    await reopened.evaluate(() => window.tigerDuck.requestTigerSync(true));
    const next = state.requests.length;
    backendHandler.respond = backend;
    await requestSync(reopened);
    expect(state.requests.slice(next)).toContainEqual({ method: "GET", url: "/v4/pen-pals", ifNoneMatch: state.etag });
    expect(await entries()).toEqual(expect.arrayContaining(people));
    await expect(reopened.getByRole("button", { name: /Penny Algorithms/ }).first()).toBeVisible();
    expect(deletes()).toHaveLength(1);
  }, testInfo, desktopOptions);
});

restartTest("a delayed list cannot restore a removed pen pal, including after restart beside a same-name copy", async ({
  page, desktop, desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  const state = twoPenPalBackend();
  state.end = async () => 204;
  state.list[1].class_table_version = state.tables[hanaId].version;
  const backend = penPalBackend(state);
  backendHandler.respond = backend;
  schoolHandler.respond = schoolWithPenPalCourses();
  await openPenny(page);
  await importCopy(page, "Penny");
  const before = await page.evaluate(() => window.tigerDuck.getImportedTimetables());
  const copy = before.find(p => !p.penPal);
  expect(copy?.nickname).toBe("Penny");
  const switcher = page.getByRole("button", { name: "Switch class table" });
  await switcher.click();
  await page.getByRole("menuitemradio", { name: "Penny", checked: false }).click();
  await expect(page.getByRole("button", { name: /Penny Algorithms/ }).first()).toBeVisible();

  const delayed = Promise.withResolvers<void>();
  let held = false;
  const old = twoPenPalBackend();
  old.list[1].class_table_version = old.tables[hanaId].version;
  old.etag = '"before-removal"';
  const subsequent: (string | undefined)[] = [];
  backendHandler.respond = async (req, res) => {
    if (req.url !== "/v4/pen-pals") return backend(req, res);
    if (!held) {
      held = true;
      await delayed.promise;
      return penPalBackend(old)(req, res);
    }
    // A new list is unavailable, so it cannot mask a stale cache write.
    subsequent.push(req.headers["if-none-match"]);
    req.resume();
    res.writeHead(403).end();
  };
  const refresh = requestSync(page);
  try {
    await expect.poll(() => held).toBe(true);
    const confirm = await askToEnd(page);
    await confirm.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(switcher).toHaveText(fakeStudentId);
  } finally {
    delayed.resolve();
  }
  await refresh;
  await page.evaluate(() => window.tigerDuck.requestTigerSync(true));
  const remaining = (target: Page) => target.evaluate(() => window.tigerDuck.getImportedTimetables());
  const expected = before.filter(p => p.penPal?.pairingId !== pennyId);
  expect(await remaining(page)).toEqual(expected);
  expect(subsequent.length).toBeGreaterThan(0);
  expect(subsequent[0]).toBeUndefined();
  await desktop.close();
  await withDesktop(async app => {
    const reopened = await app.firstWindow();
    await reopened.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
    await choosePerson(reopened, "Penny");
    await reopened.getByRole("button", { name: "More actions" }).click();
    await expect(reopened.getByRole("menuitem", { name: "Remove class table" })).toBeVisible();
    expect(await remaining(reopened)).toEqual(expected);
  }, testInfo, desktopOptions);
});

for (const hold of ["recovery read", "confirmed write", "failed replacement", "cleanup retry"]) {
  test(`sign-out during a pen pal ${hold} stops further cache access`, async ({
    desktop, page, schoolHandler, backendHandler,
  }, testInfo) => {
    const state = twoPenPalBackend();
    state.end = async () => 204;
    backendHandler.respond = penPalBackend(state);
    schoolHandler.respond = schoolWithPenPalCourses();
    const reading = hold === "recovery read";
    if (!reading) await openPenny(page);
    const file = desktopProfilePath(testInfo, "feature-cache", "personal", "timetable", "imported.json");
    const disk = await desktop.evaluateHandle((_, { file, pending, hold }) => {
      const fs = process.getBuiltinModule("node:fs/promises") as typeof import("node:fs/promises");
      const gate = Promise.withResolvers<void>();
      const events: string[] = [];
      if (hold === "cleanup retry") {
        const rm = fs.rm;
        let attempts = 0;
        fs.rm = async (path, options) => {
          if (path === pending) {
            attempts++;
            if (attempts === 1) throw Object.assign(new Error("Locked"), { code: "EPERM" });
            if (attempts === 2) {
              events.push("held");
              await gate.promise;
            }
          }
          return rm(path, options);
        };
      }
      fs.readFile = new Proxy(fs.readFile, {
        async apply(read, self, args) {
          if (hold === "recovery read" && args[0] === pending && !events.length) {
            events.push("held");
            await gate.promise;
          }
          if (args[0] === file && events.length) events.push("read");
          return Reflect.apply(read, self, args);
        },
      });
      fs.writeFile = new Proxy(fs.writeFile, {
        async apply(write, self, args) {
          const result = await Reflect.apply(write, self, args);
          if (hold === "confirmed write" && String(args[0]).startsWith(file + ".")) {
            events.push("held");
            await gate.promise;
          }
          return result;
        },
      });
      const rename = fs.rename;
      fs.rename = async (from, to) => {
        if (to === file && hold === "failed replacement") {
          events.push("held");
          await gate.promise;
          throw Object.assign(new Error("Locked"), { code: "EPERM" });
        }
        if (to === file || to === pending) events.push("rename");
        return rename(from, to);
      };
      return { events, release: gate.resolve };
    }, { file, pending: resolve(file, "../pending-removals.json"), hold });
    if (reading) await expect(await signInToSchool(page)).toHaveCount(0);
    const result = page.evaluate(async reading => {
      const people = await window.tigerDuck.getImportedTimetables();
      if (reading) return people;
      return window.tigerDuck.endPenPal(people.find(p => p.nickname === "Penny")!.id)
        .then(() => "accepted", () => "rejected");
    }, reading);
    let clearing;
    try {
      await expect.poll(() => disk.evaluate(state => state.events)).toContain("held");
      clearing = page.evaluate(() => window.tigerDuck.signOut());
      await expect.poll(() => page.evaluate(() => window.tigerDuck.getSchoolStudentId())).toBeNull();
    } finally {
      await disk.evaluate(state => state.release());
    }
    await clearing;
    if (hold === "cleanup retry") expect(await result).toBe("accepted");
    else expect(await result).toEqual(reading ? [] : "rejected");
    expect(await disk.evaluate(state => state.events.slice(state.events.indexOf("held")))).toEqual(["held"]);
    expect(state.requests.filter(r => r.method === "DELETE")).toHaveLength(reading ? 0 : 1);
    expect(await page.evaluate(() => window.tigerDuck.getImportedTimetables())).toEqual([]);
  });
}

test("a repeated removal and a late answer cannot remove a new account's same-name pen pal", async ({
  page, schoolHandler, backendHandler,
}) => {
  const first = twoPenPalBackend();
  const delayed = Promise.withResolvers<void>();
  first.end = async () => {
    await delayed.promise;
    return 204;
  };
  const nextId = "B00015991";
  schoolHandler.respond = schoolWithPenPalCourses([fakeStudentId, nextId]);
  const serve = penPalBackend(first);
  const deletes: string[] = [];
  backendHandler.respond = (req, res) => {
    if (req.method === "DELETE") deletes.push(req.url!);
    return serve(req, res);
  };
  await openPenny(page);
  const people = await page.evaluate(() => window.tigerDuck.getImportedTimetables());
  const penny = people.find(p => p.nickname === "Penny")!.id;
  const hana = people.find(p => p.nickname === "Hana")!.id;
  const remove = (id: string) => page.evaluate(localId => window.tigerDuck.endPenPal(localId), id);
  const pending = remove(penny).then(() => "accepted", () => "rejected");
  const next = twoPenPalBackend();
  next.end = async () => 500;
  const other = penPalBackend(next);
  try {
    await expect.poll(() => deletes).toEqual([`/v4/pen-pals/${pennyId}`]);
    await expect(remove(penny)).rejects.toThrow();
    await expect(remove(hana)).rejects.toThrow();
    expect(deletes).toEqual([`/v4/pen-pals/${pennyId}`]);
    await page.evaluate(() => window.tigerDuck.signOut());
    backendHandler.respond = (req, res) => {
      if (req.url !== "/v4/auth/login") return other(req, res);
      req.resume();
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
        ...fakeTigerDuckSession, user: { ...fakeTigerDuckSession.user, student_id: nextId },
      }));
    };
    await expect(await signInToSchool(page, { studentId: nextId })).toHaveCount(0);
    await page.evaluate(() => window.tigerDuck.setTigerSyncPreferences({ cloud_sync_enabled: true }));
    await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
    await page.evaluate(() => window.tigerDuck.requestTigerSync(true));
    await choosePerson(page, "Penny");
    await expect(remove(penny)).rejects.toThrow();
    expect(next.requests.filter(r => r.method === "DELETE")).toEqual([]);
    const newPenny = await page.evaluate(async () => (await window.tigerDuck.getImportedTimetables())
      .find(p => p.nickname === "Penny")!.id);
    await expect(remove(newPenny)).rejects.toThrow();
    expect(next.requests.filter(r => r.method === "DELETE").map(r => r.url)).toEqual([`/v4/pen-pals/${pennyId}`]);
  } finally {
    delayed.resolve();
  }
  expect(await pending).toBe("rejected");
  await expect(page.getByRole("button", { name: /Penny Algorithms/ }).first()).toBeVisible();
});

test("pen pals appear beside imported tables with live school courses and owner colors, and follow dropped courses", async ({
  page, schoolHandler, backendHandler,
}) => {
  const state = twoPenPalBackend();
  backendHandler.respond = penPalBackend(state);
  schoolHandler.respond = schoolWithPenPalCourses();
  await expect(await signInToSchool(page)).toHaveCount(0);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();

  const switcher = page.getByRole("button", { name: "Switch class table" });
  await expect.poll(() => state.requests.filter(r => r.url === "/v4/pen-pals").length).toBeGreaterThan(0);
  await expect.poll(() => state.requests.filter(r => r.url === `/v4/pen-pals/${pennyId}/class-table`).length)
    .toBeGreaterThan(0);
  await expect.poll(() => state.requests.filter(r => r.url === `/v4/pen-pals/${hanaId}/class-table`).length)
    .toBeGreaterThan(0);
  await expect(switcher).toBeVisible();

  await choosePerson(page, "Penny");
  const table = page.getByRole("table", { name: "Class table" });
  await expect(table.getByRole("button", { name: /Penny Algorithms.*IB-405/ }).first()).toBeVisible();
  await expect(table.getByRole("button", { name: /MA1010001 Lecture.*IB-405/ }).first()).toBeVisible();
  const tile = table.getByRole("button", { name: /Penny Algorithms.*IB-405/ }).first();
  await expect.poll(async () => tile.evaluate(element => getComputedStyle(element).backgroundColor))
    .toBe("rgba(211, 84, 0, 0.4)");

  // A pen pal offers rename (the #219 document) but no local class table removal; pairing ends on the backend.
  await page.getByRole("button", { name: "More actions" }).click();
  await expect(page.getByRole("menuitem", { name: "Remove class table" })).toHaveCount(0);
  await expect(page.getByRole("menuitem", { name: "Rename" })).toBeVisible();
  await page.keyboard.press("Escape");

  // Penny drops MA1010001; the next sync reflects it without re-pairing.
  state.tables[pennyId] = {
    version: "a2",
    courses: [{ course_no: "CS1010001", color: "#D35400" }],
  };
  state.list = state.list.map(entry => entry.id === pennyId
    ? { ...entry, class_table_version: "a2" } : entry);
  state.etag = '"v2"';
  await requestSync(page);
  await expect.poll(() => state.requests.filter(r => r.url === `/v4/pen-pals/${pennyId}/class-table`).length)
    .toBeGreaterThanOrEqual(2);
  await expect(table.getByRole("button", { name: /MA1010001 Lecture/ })).toHaveCount(0);
  await expect(table.getByRole("button", { name: /Penny Algorithms.*IB-405/ }).first()).toBeVisible();

  // The list is revalidated by ETag on the following pass, and an unchanged version is not re-read.
  const classTableReads = state.requests.filter(r => r.url === `/v4/pen-pals/${pennyId}/class-table`).length;
  await requestSync(page);
  await expect.poll(() => state.requests.filter(r => r.url === "/v4/pen-pals" && r.ifNoneMatch === '"v2"').length)
    .toBeGreaterThan(0);
  expect(state.requests.filter(r => r.url === `/v4/pen-pals/${pennyId}/class-table`)).toHaveLength(classTableReads);
});

test("revoking a pairing removes the pen pal and closes its course details", async ({
  page, schoolHandler, backendHandler,
}) => {
  const state = twoPenPalBackend();
  backendHandler.respond = penPalBackend(state);
  schoolHandler.respond = schoolWithPenPalCourses();
  await expect(await signInToSchool(page)).toHaveCount(0);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await expect.poll(() => state.requests.filter(r => r.url === `/v4/pen-pals/${pennyId}/class-table`).length)
    .toBeGreaterThan(0);
  await choosePerson(page, "Penny");
  const table = page.getByRole("table", { name: "Class table" });
  const tile = table.getByRole("button", { name: /Penny Algorithms.*IB-405/ }).first();
  await expect(tile).toBeVisible();
  await tile.click();
  await expect(page.locator(".course-detail-panel")).toContainText("Penny Algorithms");

  state.list = state.list.filter(entry => entry.id !== pennyId);
  state.etag = '"v2"';
  await requestSync(page);
  await expect(page.locator(".course-detail-panel")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Switch class table" })).toHaveText("FIXTURE-STUDENT");
  await page.getByRole("button", { name: "Switch class table" }).click();
  await expect(page.getByRole("menuitemradio", { name: "Penny" })).toHaveCount(0);
  await expect(page.getByRole("menuitemradio", { name: "Hana" })).toBeVisible();
});

test("paused and frozen pen pals keep their last read table marked, and turning TigerSync off hides pen pals", async ({
  page, schoolHandler, backendHandler,
}) => {
  const state = twoPenPalBackend();
  // The list must announce the version Hana's table answers with, or every later pass reads it again.
  state.list = state.list.map(entry => entry.id === hanaId
    ? { ...entry, class_table_version: state.tables[hanaId].version } : entry);
  backendHandler.respond = penPalBackend(state);
  schoolHandler.respond = schoolWithPenPalCourses();
  await expect(await signInToSchool(page)).toHaveCount(0);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await expect.poll(() => state.requests.filter(r => r.url === `/v4/pen-pals/${hanaId}/class-table`).length)
    .toBeGreaterThan(0);

  state.list = [
    { id: pennyId, student_id: "B20000001", name: "Penny", paused: true, paused_by: "them", class_table_version: "0" },
    { id: hanaId, student_id: "B20000002", name: "Hana", allows_live: false, class_table_version: "0" },
  ];
  state.etag = '"v2"';
  const reads = state.requests.filter(r => r.url.endsWith("/class-table")).length;
  await requestSync(page);
  await expect.poll(() => state.requests.filter(r => r.url === "/v4/pen-pals" && r.ifNoneMatch === '"v1"').length)
    .toBeGreaterThan(0);

  const switcher = page.getByRole("button", { name: "Switch class table" });
  await switcher.click();
  await expect(page.getByRole("menuitemradio", { name: /Penny/ }).locator("[data-pen-pal-mark='paused']")).toBeVisible();
  await expect(page.getByRole("menuitemradio", { name: /Hana/ }).locator("[data-pen-pal-mark='frozen']")).toBeVisible();
  await page.evaluate(() => window.tigerDuck.requestTigerSync(true));
  expect(state.requests.filter(r => r.url.endsWith("/class-table"))).toHaveLength(reads);
  await page.getByRole("menuitemradio", { name: /Penny/ }).click();
  await expect(page.getByRole("table", { name: "Class table" }).getByRole("button", { name: /Penny Algorithms/ }).first())
    .toBeVisible();

  await page.evaluate(() => window.tigerDuck.setTigerSyncPreferences({ cloud_sync_enabled: false }));
  await expect.poll(async () => (await page.evaluate(() => window.tigerDuck.getImportedTimetables()))
    .some(person => person.penPal)).toBe(false);
  await expect(page.getByRole("button", { name: "Switch class table" })).toHaveCount(0);
});

async function importCopy(page: Page, nickname: string) {
  const png = readFileSync(resolve(__dirname, "fixtures/share-codes/ONE_TERM.png.base64"), "ascii");
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.getByRole("button", { name: "Add class table" }).click(),
  ]);
  await chooser.setFiles({ name: "ONE_TERM.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  const dialog = page.getByRole("dialog", { name: "Add class table" });
  await dialog.getByRole("textbox").fill(nickname);
  await dialog.getByRole("button", { name: "Import", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: "Switch class table" })).toHaveText(nickname);
}

test("removing an imported class table leaves pen pals paired", async ({
  page, schoolHandler, backendHandler,
}) => {
  const state = twoPenPalBackend();
  backendHandler.respond = penPalBackend(state);
  schoolHandler.respond = schoolWithPenPalCourses();
  await expect(await signInToSchool(page)).toHaveCount(0);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await expect.poll(() => state.requests.filter(r => r.url === `/v4/pen-pals/${pennyId}/class-table`).length)
    .toBeGreaterThan(0);
  await importCopy(page, "Alex");

  let people = await page.evaluate(() => window.tigerDuck.getImportedTimetables());
  expect(people.map(person => person.nickname).sort()).toEqual(["Alex", "Hana", "Penny"]);
  expect(people.find(person => person.nickname === "Alex")?.penPal).toBeUndefined();
  expect(people.find(person => person.nickname === "Penny")?.penPal).toBeDefined();

  await page.getByRole("button", { name: "More actions" }).click();
  const remove = page.getByRole("menuitem", { name: "Remove class table", exact: true });
  await expect(remove).toBeVisible();
  await remove.click();
  const confirmation = page.getByRole("alertdialog", { name: "Remove class table Alex?", exact: true });
  await confirmation.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("button", { name: "Switch class table" })).toHaveText("Alex");
  await page.getByRole("button", { name: "More actions" }).click();
  await remove.click();
  await confirmation.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(confirmation).toBeHidden();
  people = await page.evaluate(() => window.tigerDuck.getImportedTimetables());
  expect(people.map(person => person.nickname).sort()).toEqual(["Hana", "Penny"]);
  expect(people.map(person => person.penPal?.pairingId).sort()).toEqual([pennyId, hanaId]);
  expect(state.requests.filter(request => request.method !== "GET")).toEqual([]);
});

test("signing out clears pen pals, and a late class-table answer does not leak to the next account", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  const state = twoPenPalBackend();
  let release!: () => void;
  state.gateClassTable = new Promise(resolveGate => { release = resolveGate; });
  backendHandler.respond = penPalBackend(state);
  schoolHandler.respond = fakeTimetable("Software Engineering", {
    studentIds: ["FIXTURE-STUDENT", "B00015991"],
    importedCourse: (_semester, courseNo) => ({
      CourseName: `${courseNo} Lecture`, Node: "M1", ClassRoomNo: "IB-405",
    }),
  });
  await expect(await signInToSchool(page)).toHaveCount(0);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await expect.poll(() => state.requests.filter(r => r.url === `/v4/pen-pals/${pennyId}/class-table`).length)
    .toBeGreaterThan(0);

  const button = await signOutButton(desktop, page);
  await button.click();
  await button.page().getByRole("alertdialog", { name: "Sign out" })
    .getByRole("button", { name: "Sign out" }).click();
  await expect(await signInToSchool(page, { studentId: "B00015991" })).toHaveCount(0);
  release();
  state.gateClassTable = undefined;
  state.list = [];
  state.etag = '"v2"';
  await requestSync(page);

  const people: { nickname: string; penPal?: unknown }[] =
    await page.evaluate(() => window.tigerDuck.getImportedTimetables());
  expect(people.some(person => person.penPal)).toBe(false);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await expect(page.getByRole("button", { name: "Switch class table" })).toHaveCount(0);
});

test("no pen pal requests are made while course sync is off", async ({
  page, schoolHandler, backendHandler,
}) => {
  const state = twoPenPalBackend();
  backendHandler.respond = penPalBackend(state);
  schoolHandler.respond = schoolWithPenPalCourses();
  await expect(await signInToSchool(page)).toHaveCount(0);
  // Let the sign-in pass (started with course sync on) settle, then count only later passes.
  await expect.poll(() => state.requests.filter(r => r.url === "/v4/pen-pals").length).toBeGreaterThan(0);
  await page.evaluate(() => window.tigerDuck.setTigerSyncPreferences({ sync_courses: false }));
  state.requests.length = 0;
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.evaluate(() => window.tigerDuck.requestTigerSync());
  await page.waitForTimeout(1_000);
  expect(state.requests.filter(r => r.url === "/v4/pen-pals")).toHaveLength(0);
});

for (const paused of [false, true]) test(`never-shared pen pal (paused=${paused}) shows empty for Penny, not the own table`, async ({
  page, schoolHandler, backendHandler,
}) => {
  const state = twoPenPalBackend();
  state.list[0] = { ...state.list[0], allows_live: false, paused, paused_by: paused ? "them" : null, class_table_version: "0" };
  backendHandler.respond = penPalBackend(state);
  schoolHandler.respond = schoolWithPenPalCourses();
  await expect(await signInToSchool(page)).toHaveCount(0);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  const table = page.getByRole("table", { name: "Class table" });
  const own = table.getByRole("button", { name: /Software Eng/ }).first();
  await expect(own).toBeVisible();
  await expect.poll(() => state.requests.filter(r => r.url === "/v4/pen-pals").length).toBeGreaterThan(0);

  await choosePerson(page, "Penny");
  await expect(page.getByRole("button", { name: "Switch class table" })).toHaveText("Penny");
  await expect(page.getByText("No courses in this semester", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Software Eng/ })).toHaveCount(0);
  await expect(page.locator(".course-detail-panel")).toHaveCount(0);
  expect(state.requests.filter(r => r.url === `/v4/pen-pals/${pennyId}/class-table`)).toHaveLength(0);
});

test("a pen pal term that exists but is empty shows the empty state, not the own table", async ({
  page, schoolHandler, backendHandler,
}) => {
  const state = twoPenPalBackend();
  state.tables[hanaId] = { version: "b1", courses: [] };
  backendHandler.respond = penPalBackend(state);
  schoolHandler.respond = schoolWithPenPalCourses();
  await expect(await signInToSchool(page)).toHaveCount(0);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await expect.poll(() => state.requests.filter(r => r.url === `/v4/pen-pals/${hanaId}/class-table`).length).toBeGreaterThan(0);
  await choosePerson(page, "Hana");
  await expect(page.getByRole("button", { name: "Switch class table" })).toHaveText("Hana");
  await expect(page.getByText("No courses in this semester", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Software Eng/ })).toHaveCount(0);
});

// The school's current term is 1142, so that is the semester being viewed before anyone is switched to.
function schoolInTerm1142() {
  return fakeTimetable("Software Engineering", {
    term: "1142",
    importedCourse: (semester, courseNo) => ({
      CourseName: `${semester} ${courseNo}`, Node: "M1", ClassRoomNo: "IB-405", CreditPoint: 3,
    }),
  });
}

/** Waits until every pen pal term is described, then opens the class table, which reads them on mount. */
async function openClassTableWithPennyTerms(page: Page, terms: number) {
  await expect.poll(async () => (await page.evaluate(() => window.tigerDuck.getImportedTimetables()))
    .find(person => person.nickname === "Penny")?.terms.filter(term => term.courses.length).length).toBe(terms);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await expect(page.getByRole("button", { name: "Semester 1142" })).toBeVisible();
}

const oneCourseTerm = (semester: string, courseNo: string) =>
  ({ semester, courses: [{ course_no: courseNo, color: null }] });

test("switching to a pen pal keeps the semester being viewed when they have it", async ({
  page, schoolHandler, backendHandler,
}) => {
  const state = twoPenPalBackend();
  state.list[1] = { ...state.list[1], allows_live: false, class_table_version: "0" };
  state.terms = { [pennyId]: [oneCourseTerm("1151", "CS1010001"), oneCourseTerm("1142", "MA1010001")] };
  backendHandler.respond = penPalBackend(state);
  schoolHandler.respond = schoolInTerm1142();
  await expect(await signInToSchool(page)).toHaveCount(0);
  await openClassTableWithPennyTerms(page, 2);

  await choosePerson(page, "Penny");
  const picker = page.getByLabel("Semester", { exact: true });
  const shown = picker.locator("option:checked");
  await expect(shown).toHaveText("1142");
  await expect(page.getByRole("button", { name: /1142 MA1010001/ }).first()).toBeVisible();

  // The semester picked on Penny's table is now the viewed one, even past someone with nothing to show.
  await picker.selectOption({ label: "1151" });
  await choosePerson(page, "Hana");
  await expect(page.getByText("No courses in this semester", { exact: true })).toBeVisible();
  await choosePerson(page, "Penny");
  await expect(shown).toHaveText("1151");

  // The own table keeps its own semester.
  await choosePerson(page, "FIXTURE-STUDENT");
  await expect(page.getByRole("button", { name: "Semester 1142" })).toBeVisible();
});

test("a pen pal without the viewed semester opens on their newest, however the backend orders them", async ({
  page, schoolHandler, backendHandler,
}) => {
  const state = twoPenPalBackend();
  state.terms = { [pennyId]: [
    oneCourseTerm("1131", "CS1010001"), oneCourseTerm("1151", "MA1010001"), oneCourseTerm("114H", "CS1020001"),
  ] };
  backendHandler.respond = penPalBackend(state);
  schoolHandler.respond = schoolInTerm1142();
  await expect(await signInToSchool(page)).toHaveCount(0);
  await openClassTableWithPennyTerms(page, 3);

  await choosePerson(page, "Penny");
  await expect(page.getByLabel("Semester", { exact: true }).locator("option:checked")).toHaveText("1151");
  await expect(page.getByRole("button", { name: /1151 MA1010001/ }).first()).toBeVisible();
  // Mac `ImportedPerson.semesters`: newest first, the summer term between its neighbours.
  await expect(page.getByLabel("Semester", { exact: true }).locator("option")).toHaveText(["1151", "114H", "1131"]);
});

/** Holds Penny's class-table answer back; the returned function lets it through. */
function holdClassTables(state: PenPalBackend) {
  let release!: () => void;
  state.gateClassTable = new Promise<void>(resolveGate => { release = resolveGate; });
  return () => {
    state.gateClassTable = undefined;
    release();
  };
}

/** Switches from the own 1142 table to Penny while her first class-table read is still unanswered. */
async function choosePennyBeforeHerFirstTable(page: Page, state: PenPalBackend) {
  await expect.poll(() => state.requests.some(r => r.url === `/v4/pen-pals/${pennyId}/class-table`)).toBe(true);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await expect(page.getByRole("button", { name: "Semester 1142" })).toBeVisible();
  await choosePerson(page, "Penny");
  await expect(page.getByText("No courses in this semester", { exact: true })).toBeVisible();
}

test("a pen pal chosen before their first table arrives opens on their newest semester", async ({
  page, schoolHandler, backendHandler,
}) => {
  const state = twoPenPalBackend();
  state.list = [state.list[0]];
  state.terms = { [pennyId]: [oneCourseTerm("1131", "MA1010001"), oneCourseTerm("1151", "CS1010001")] };
  const release = holdClassTables(state);
  backendHandler.respond = penPalBackend(state);
  schoolHandler.respond = schoolInTerm1142();
  await expect(await signInToSchool(page)).toHaveCount(0);
  await choosePennyBeforeHerFirstTable(page, state);

  release();
  await expect(page.getByRole("button", { name: /1151 CS1010001/ }).first()).toBeVisible();
  const picker = page.getByLabel("Semester", { exact: true });
  await expect(picker.locator("option:checked")).toHaveText("1151");
  await expect(picker.locator("option")).toHaveText(["1151", "1131"]);
});

test("a pen pal chosen before their first table arrives keeps the viewed semester when it has it", async ({
  page, schoolHandler, backendHandler,
}) => {
  const state = twoPenPalBackend();
  state.list = [state.list[0]];
  state.terms = { [pennyId]: [oneCourseTerm("1151", "CS1010001"), oneCourseTerm("1142", "MA1010001")] };
  const release = holdClassTables(state);
  backendHandler.respond = penPalBackend(state);
  schoolHandler.respond = schoolInTerm1142();
  await expect(await signInToSchool(page)).toHaveCount(0);
  await choosePennyBeforeHerFirstTable(page, state);

  release();
  await expect(page.getByRole("button", { name: /1142 MA1010001/ }).first()).toBeVisible();
  await expect(page.getByLabel("Semester", { exact: true }).locator("option:checked")).toHaveText("1142");
});

test("a pen pal whose first table has zero semesters opens on the first semester a later sync adds", async ({
  page, schoolHandler, backendHandler,
}) => {
  const state = twoPenPalBackend();
  state.list = [state.list[0]];
  state.terms = { [pennyId]: [] };
  const release = holdClassTables(state);
  backendHandler.respond = penPalBackend(state);
  schoolHandler.respond = schoolInTerm1142();
  await expect(await signInToSchool(page)).toHaveCount(0);
  await choosePennyBeforeHerFirstTable(page, state);

  // First arrival lands with zero semesters: stays empty and still awaits the first semester.
  release();
  await expect.poll(async () => (await page.evaluate(() => window.tigerDuck.getImportedTimetables()))
    .find(person => person.penPal?.pairingId === pennyId)?.penPal?.appliedClassTableVersion).toBe("a1");
  await expect(page.getByText("No courses in this semester", { exact: true })).toBeVisible();

  // A later sync adds Penny's first semester: it is picked and its courses show.
  state.terms = { [pennyId]: [oneCourseTerm("1151", "CS1010001")] };
  state.tables[pennyId] = { ...state.tables[pennyId], version: "a2" };
  state.list = [{ ...state.list[0], class_table_version: "a2" }];
  state.etag = '"a2"';
  await requestSync(page);

  await expect(page.getByText("Semester 1151", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /1151 CS1010001/ }).first()).toBeVisible();
});

test("revoking a pen pal while awaiting their first table falls back to the own table", async ({
  page, schoolHandler, backendHandler,
}) => {
  const state = twoPenPalBackend();
  state.list = [state.list[0]];
  state.terms = { [pennyId]: [] };
  const release = holdClassTables(state);
  backendHandler.respond = penPalBackend(state);
  schoolHandler.respond = schoolInTerm1142();
  await expect(await signInToSchool(page)).toHaveCount(0);
  await choosePennyBeforeHerFirstTable(page, state);

  // Revoke while still awaiting terms, then release the held response.
  state.list = [];
  state.etag = '"v2"';
  release();
  await requestSync(page);

  await expect(page.getByRole("button", { name: "Switch class table" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Semester 1142" })).toBeVisible();
});

test("a first pen pal table that arrives after switching back leaves the own table shown", async ({
  page, schoolHandler, backendHandler,
}) => {
  const state = twoPenPalBackend();
  state.list = [state.list[0]];
  state.terms = { [pennyId]: [oneCourseTerm("1151", "CS1010001")] };
  const release = holdClassTables(state);
  backendHandler.respond = penPalBackend(state);
  schoolHandler.respond = schoolInTerm1142();
  await expect(await signInToSchool(page)).toHaveCount(0);
  await choosePennyBeforeHerFirstTable(page, state);
  await choosePerson(page, "FIXTURE-STUDENT");

  release();
  await expect.poll(async () => (await page.evaluate(() => window.tigerDuck.getImportedTimetables()))
    .find(person => person.nickname === "Penny")?.terms[0]?.courses.length).toBe(1);
  await expect(page.getByRole("button", { name: "Switch class table" })).toHaveText("FIXTURE-STUDENT");
  await expect(page.getByRole("button", { name: "Semester 1142" })).toBeVisible();
  await expect(page.getByRole("button", { name: /1151 CS1010001/ })).toHaveCount(0);
});

test("a shown pen pal semester that a refresh removes stays blank through later refreshes", async ({
  page, schoolHandler, backendHandler,
}) => {
  const state = twoPenPalBackend();
  state.list = [state.list[0]];
  state.terms = { [pennyId]: [oneCourseTerm("1151", "CS1010001")] };
  const release = holdClassTables(state);
  backendHandler.respond = penPalBackend(state);
  schoolHandler.respond = schoolInTerm1142();
  await expect(await signInToSchool(page)).toHaveCount(0);
  await choosePennyBeforeHerFirstTable(page, state);
  release();
  await expect(page.getByRole("button", { name: /1151 CS1010001/ }).first()).toBeVisible();

  const publish = async (version: string, terms: ReturnType<typeof oneCourseTerm>[]) => {
    state.terms = { [pennyId]: terms };
    state.tables[pennyId] = { ...state.tables[pennyId], version };
    state.list = [{ ...state.list[0], class_table_version: version }];
    state.etag = `"${version}"`;
    await requestSync(page);
  };
  await publish("a2", []);
  const empty = page.getByText("No courses in this semester", { exact: true });
  await expect(empty).toBeVisible();

  await publish("a3", [oneCourseTerm("1131", "MA1010001")]);
  const picker = page.getByRole("combobox", { name: "Semester", exact: true });
  await expect(picker.locator("option", { hasText: "1131" })).toHaveCount(1);
  await expect(picker.locator("option:checked")).toHaveText("");
  await expect(empty).toBeVisible();
  await expect(page.getByRole("button", { name: /Software Eng|1131 MA1010001/ })).toHaveCount(0);

  await picker.selectOption({ label: "1131" });
  await expect(page.getByRole("button", { name: /1131 MA1010001/ }).first()).toBeVisible();
});

test("an imported class table opens on the viewed semester, as a pen pal's does", async ({
  page, schoolHandler, backendHandler,
}) => {
  const state = twoPenPalBackend();
  state.list = [];
  backendHandler.respond = penPalBackend(state);
  schoolHandler.respond = schoolInTerm1142();
  await expect(await signInToSchool(page)).toHaveCount(0);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await expect(page.getByRole("button", { name: "Semester 1142" })).toBeVisible();

  // The image lists 1151, 114H, 1142 and 1141.
  const png = readFileSync(resolve(__dirname, "fixtures/share-codes/SEVERAL_TERMS_WITH_SUMMER.png.base64"), "ascii");
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.getByRole("button", { name: "Add class table" }).click(),
  ]);
  await chooser.setFiles({ name: "terms.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  const dialog = page.getByRole("dialog", { name: "Add class table" });
  await dialog.getByRole("textbox").fill("Alex");
  await dialog.getByRole("button", { name: "Import", exact: true }).click();
  const picker = page.getByLabel("Semester", { exact: true });
  const shown = picker.locator("option:checked");
  await expect(shown).toHaveText("1142");

  // Back from the own table, the viewed semester is the own one again.
  await picker.selectOption({ label: "1151" });
  await choosePerson(page, "FIXTURE-STUDENT");
  await choosePerson(page, "Alex");
  await expect(shown).toHaveText("1142");
});

test("removing the shown pen pal term shows empty for Penny and closes its details, not the own table", async ({
  page, schoolHandler, backendHandler,
}) => {
  const state = twoPenPalBackend();
  state.terms = {
    [pennyId]: [
      { semester: "1151", courses: [{ course_no: "CS1010001", color: "#D35400" }] },
      // Older than 1151: Penny opens on 1151, their newest, as the viewed 1232 is not theirs.
      { semester: "1142", courses: [{ course_no: "MA1010001", color: null }] },
    ],
  };
  backendHandler.respond = penPalBackend(state);
  schoolHandler.respond = schoolWithPenPalCourses();
  await expect(await signInToSchool(page)).toHaveCount(0);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await expect.poll(() => state.requests.filter(r => r.url === `/v4/pen-pals/${pennyId}/class-table`).length).toBeGreaterThan(0);
  await choosePerson(page, "Penny");
  const table = page.getByRole("table", { name: "Class table" });
  await expect(table.getByRole("button", { name: /Penny Algorithms/ }).first()).toBeVisible();
  await page.getByLabel("Semester").selectOption("1");
  await expect(table.getByRole("button", { name: /MA1010001 Lecture/ }).first()).toBeVisible();
  await table.getByRole("button", { name: /MA1010001 Lecture/ }).first().click();
  await expect(page.locator(".course-detail-panel")).toContainText("MA1010001 Lecture");

  state.terms[pennyId] = [{ semester: "1151", courses: [{ course_no: "CS1010001", color: "#D35400" }] }];
  state.tables[pennyId] = { version: "a2", courses: [{ course_no: "CS1010001", color: "#D35400" }] };
  state.list = state.list.map(entry => entry.id === pennyId ? { ...entry, class_table_version: "a2" } : entry);
  state.etag = '"v2"';
  await requestSync(page);
  await expect.poll(() => state.requests.filter(r => r.url === `/v4/pen-pals/${pennyId}/class-table`).length).toBeGreaterThanOrEqual(2);
  await expect(page.getByText("No courses in this semester", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Software Eng/ })).toHaveCount(0);
  await expect(page.locator(".course-detail-panel")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Switch class table" })).toHaveText("Penny");
  // The one semester Penny still shares can be picked from the empty one.
  const semesters = page.getByRole("combobox", { name: "Semester", exact: true });
  await expect(semesters.locator("option:checked")).toHaveText("");
  await semesters.press("ArrowDown");
  await expect(page.getByText("Semester 1151", { exact: true })).toBeVisible();
  await expect(table.getByRole("button", { name: /Penny Algorithms/ }).first()).toBeVisible();
});

const roomChange = (id: number, courseNo: string, room: string) => ({
  id, course_no: courseNo, kind: "room", room, periods: null, class_days: ["2026-07-20"],
});

test("drawn pen pal courses join the teaching-term query once and follow drops, pause, revoke and restoration", async ({
  page, schoolHandler, backendHandler,
}) => {
  const state = twoPenPalBackend();
  // Hana shares Penny's CS1010001: the query lists it once, and both tables show the same change.
  state.tables[hanaId].courses.push({ course_no: "CS1010001", color: null });
  state.changes = [roomChange(1, "CS1010001", "ZZ-999"),
    { ...roomChange(2, "CS1020001", "ZZ-888"), class_days: ["2026-07-22"] }];
  backendHandler.respond = withTeachingTerm("1151", penPalBackend(state));
  schoolHandler.respond = schoolWithPenPalCourses();
  await page.clock.setFixedTime(new Date("2026-07-19T17:00:00Z"));
  await expect(await signInToSchool(page)).toHaveCount(0);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();

  await expect.poll(() => state.changeRequests.some(request => request.term === "1151" &&
    request.courses.includes("CS1010001") && request.courses.includes("MA1010001") &&
    request.courses.includes("CS1020001"))).toBe(true);
  const queried = state.changeRequests.find(request => request.courses.includes("CS1010001"))!;
  expect(queried.courses.filter(course => course === "CS1010001")).toHaveLength(1);
  expect(queried.kinds).toEqual(["assessment", "online"]);
  // No pen pal identity travels with the course-change query.
  const sent = JSON.stringify(state.changeRequests);
  for (const identity of ["Penny", "Hana", "B20000001", "B20000002", pennyId, hanaId]) {
    expect(sent).not.toContain(identity);
  }

  await expect.poll(async () => (await page.evaluate(() => window.tigerDuck.getCachedCourseChanges()))
    ?.changes.map(change => change.course_no)).toEqual(expect.arrayContaining(["CS1010001", "CS1020001"]));
  const table = page.getByRole("table", { name: "Class table" });
  await choosePerson(page, "Penny");
  await expect(table).toContainText("ZZ-999");
  await expect(table.getByRole("button", { name: /Penny Algorithms.*ZZ-999/ }).first()).toBeVisible();
  await choosePerson(page, "Hana");
  await expect(table.getByRole("button", { name: /Penny Algorithms.*ZZ-999/ }).first()).toBeVisible();
  await expect(table.getByRole("button", { name: /CS1020001 Lecture.*ZZ-888/ }).first()).toBeVisible();

  // Penny drops MA1010001: the next query no longer carries it.
  state.tables[pennyId] = { version: "a2", courses: [
    { course_no: "CS1010001", color: "#D35400" }] };
  state.list = state.list.map(entry => entry.id === pennyId
    ? { ...entry, class_table_version: "a2" } : entry);
  state.etag = '"v2"';
  state.changeRequests.length = 0;
  await requestSync(page);
  await expect.poll(() => state.changeRequests.some(request =>
    request.courses.includes("CS1010001") && !request.courses.includes("MA1010001"))).toBe(true);

  // Penny pauses: her last read table is still on screen, so it keeps its changes, as on Mac.
  state.list = state.list.map(entry => entry.id === pennyId
    ? { ...entry, paused: true, paused_by: "them", class_table_version: "0" } : entry);
  state.etag = '"v3"';
  await requestSync(page);
  await page.getByRole("button", { name: "Switch class table" }).click();
  await expect(page.getByRole("menuitemradio", { name: /Penny/ }).locator("[data-pen-pal-mark='paused']")).toBeVisible();
  await page.getByRole("menuitemradio", { name: /Penny/ }).click();
  await expect(table.getByRole("button", { name: /Penny Algorithms.*ZZ-999/ }).first()).toBeVisible();

  // Hana is revoked: her own number leaves the query; the one Penny's table still shows stays.
  state.list = state.list.filter(entry => entry.id !== hanaId);
  state.etag = '"v4"';
  state.changeRequests.length = 0;
  await requestSync(page);
  await expect.poll(() => state.changeRequests.some(request =>
    request.courses.includes("CS1010001") && !request.courses.includes("CS1020001"))).toBe(true);
  await expect(table.getByRole("button", { name: /Penny Algorithms.*ZZ-999/ }).first()).toBeVisible();

  // Penny shares again: the course her fresh table adds back rejoins the query.
  state.tables[pennyId] = { version: "a3", courses: [
    { course_no: "CS1010001", color: "#D35400" }, { course_no: "MA1010001", color: null }] };
  state.list = state.list.map(entry => entry.id === pennyId
    ? { ...entry, paused: false, paused_by: null, class_table_version: "a3" } : entry);
  state.etag = '"v5"';
  state.changeRequests.length = 0;
  await requestSync(page);
  await expect.poll(() => state.changeRequests.some(request => request.courses.includes("MA1010001"))).toBe(true);
  await expect(table.getByRole("button", { name: /Penny Algorithms.*ZZ-999/ }).first()).toBeVisible();
});

test("paused and frozen tables keep taking refreshed course changes until sync off hides them", async ({
  page, schoolHandler, backendHandler,
}) => {
  const state = twoPenPalBackend();
  // Both share CS1010001. Hana's row announces the version her table answers with.
  state.tables[hanaId].courses.push({ course_no: "CS1010001", color: null });
  state.list[1] = { ...state.list[1], class_table_version: state.tables[hanaId].version };
  const publish = (version: string, shared: string, hanaOnly: string) => {
    state.changeVersion = version;
    state.changes = [roomChange(1, "CS1010001", shared),
      { ...roomChange(2, "CS1020001", hanaOnly), class_days: ["2026-07-22"] }];
  };
  publish("cc1", "ZZ-111", "ZZ-222");
  backendHandler.respond = withTeachingTerm("1151", penPalBackend(state));
  schoolHandler.respond = schoolWithPenPalCourses();
  await page.clock.setFixedTime(new Date("2026-07-19T17:00:00Z"));
  await expect(await signInToSchool(page)).toHaveCount(0);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  const table = page.getByRole("table", { name: "Class table" });
  const tile = (course: string, room: string) =>
    table.getByRole("button", { name: new RegExp(`${course}.*${room}`) }).first();
  await choosePerson(page, "Hana");
  await expect(tile("CS1020001 Lecture", "ZZ-222")).toBeVisible();

  // Penny pauses and Hana stops sharing: both tables stay on their last read.
  state.list = [
    { id: pennyId, student_id: "B20000001", name: "Penny", paused: true, paused_by: "them", class_table_version: "0" },
    { id: hanaId, student_id: "B20000002", name: "Hana", allows_live: false, class_table_version: "0" },
  ];
  state.etag = '"v2"';
  const tableReads = () => state.requests.filter(r => r.url.endsWith("/class-table")).length;
  const readsBefore = tableReads();
  await requestSync(page);
  const switcher = page.getByRole("button", { name: "Switch class table" });
  await switcher.click();
  await expect(page.getByRole("menuitemradio", { name: /Penny/ }).locator("[data-pen-pal-mark='paused']")).toBeVisible();
  await expect(page.getByRole("menuitemradio", { name: /Hana/ }).locator("[data-pen-pal-mark='frozen']")).toBeVisible();
  await page.keyboard.press("Escape");

  // Changes published afterwards still reach both tables, asked for by course number only.
  publish("cc2", "ZZ-333", "ZZ-444");
  state.changeRequests.length = 0;
  await switchAwayAndBack(page);
  await expect.poll(() => state.changeRequests.at(-1)?.courses)
    .toEqual(expect.arrayContaining(["CS1010001", "CS1020001", "MA1010001"]));
  expect(state.changeRequests.at(-1)!.courses.filter(course => course === "CS1010001")).toHaveLength(1);
  const sent = JSON.stringify(state.changeRequests);
  for (const identity of ["Penny", "Hana", "B20000001", "B20000002", pennyId, hanaId]) {
    expect(sent).not.toContain(identity);
  }
  await expect(tile("CS1020001 Lecture", "ZZ-444")).toBeVisible();
  await expect(tile("Penny Algorithms", "ZZ-333")).toBeVisible();
  await choosePerson(page, "Penny");
  await expect(tile("Penny Algorithms", "ZZ-333")).toBeVisible();
  expect(tableReads()).toBe(readsBefore);

  // TigerSync off hides pen pals: an answer already on its way for them must not land.
  let release!: () => void;
  let startedResolve!: () => void;
  const started = new Promise<void>(resolveStarted => { startedResolve = resolveStarted; });
  state.gateChanges = new Promise<void>(resolveGate => { release = resolveGate; });
  state.changeStarted = startedResolve;
  try {
    publish("cc3", "ZZ-555", "ZZ-666");
    await switchAwayAndBack(page);
    await started;
    await page.evaluate(() => window.tigerDuck.setTigerSyncPreferences({ cloud_sync_enabled: false }));
    await expect(switcher).toHaveCount(0);
  } finally {
    state.gateChanges = undefined;
    release();
  }
  await expect.poll(async () => (await page.evaluate(() => window.tigerDuck.getCachedCourseChanges()))?.changes)
    .toEqual([]);
  expect(state.changeRequests.at(-1)!.courses).not.toContain("CS1010001");
  expect(state.changeRequests.at(-1)!.courses).not.toContain("CS1020001");
  await expect(table.getByRole("button", { name: /ZZ-/ })).toHaveCount(0);
});

test("a delayed course-change answer cannot reappear after the pairing is revoked", async ({
  page, schoolHandler, backendHandler,
}) => {
  const state = twoPenPalBackend();
  state.changes = [roomChange(1, "CS1010001", "ZZ-111")];
  let release!: () => void;
  let startedResolve!: () => void;
  const started = new Promise<void>(resolveStarted => { startedResolve = resolveStarted; });
  backendHandler.respond = withTeachingTerm("1151", penPalBackend(state));
  schoolHandler.respond = schoolWithPenPalCourses();
  await page.clock.setFixedTime(new Date("2026-07-19T17:00:00Z"));
  await expect(await signInToSchool(page)).toHaveCount(0);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await choosePerson(page, "Penny");
  const table = page.getByRole("table", { name: "Class table" });
  await expect(table.getByRole("button", { name: /Penny Algorithms.*ZZ-111/ }).first()).toBeVisible();

  // A refresh shares a query still in flight, so let any earlier one finish first.
  await page.evaluate(() => window.tigerDuck.refreshCourseChanges());
  state.gateChanges = new Promise<void>(resolveGate => { release = resolveGate; });
  state.changeStarted = startedResolve;
  try {
    await page.evaluate(() => { void window.tigerDuck.refreshCourseChanges(); });
    await started;
    // Revoked while the answer is in flight: the stale reply must not land anywhere.
    state.list = state.list.filter(entry => entry.id !== pennyId);
    state.etag = '"v2"';
    await requestSync(page);
    await expect(page.getByRole("button", { name: "Switch class table" })).toHaveText("FIXTURE-STUDENT");
  } finally {
    state.gateChanges = undefined;
    release();
  }
  await expect.poll(() => state.changeRequests.some(request => !request.courses.includes("CS1010001") &&
    !request.courses.includes("MA1010001"))).toBe(true);
  await expect(table.getByRole("button", { name: /ZZ-111/ })).toHaveCount(0);
  const cached = await page.evaluate(() => window.tigerDuck.getCachedCourseChanges());
  expect(cached?.changes.some(change => change.course_no === "CS1010001")).not.toBe(true);
});

test("one pen pal's undecodable class table does not stop the other pen pal", async ({
  page, schoolHandler, backendHandler,
}) => {
  const state = twoPenPalBackend();
  state.malformedClassTables = [pennyId];
  backendHandler.respond = penPalBackend(state);
  schoolHandler.respond = schoolWithPenPalCourses();
  await expect(await signInToSchool(page)).toHaveCount(0);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();

  await expect.poll(() => state.requests.filter(r => r.url === `/v4/pen-pals/${pennyId}/class-table`).length)
    .toBeGreaterThan(0);
  await expect.poll(() => state.requests.filter(r => r.url === `/v4/pen-pals/${hanaId}/class-table`).length)
    .toBeGreaterThan(0);
  await choosePerson(page, "Hana");
  const table = page.getByRole("table", { name: "Class table" });
  await expect(table.getByRole("button", { name: /CS1020001 Lecture.*IB-405/ }).first()).toBeVisible();
});

test("an undecodable list row keeps the existing pen pal and table and the old ETag, and a later valid list still applies", async ({
  page, schoolHandler, backendHandler,
}) => {
  const state = twoPenPalBackend();
  backendHandler.respond = penPalBackend(state);
  schoolHandler.respond = schoolWithPenPalCourses();
  await expect(await signInToSchool(page)).toHaveCount(0);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await expect.poll(() => state.requests.filter(r => r.url === `/v4/pen-pals/${pennyId}/class-table`).length)
    .toBeGreaterThan(0);
  await choosePerson(page, "Penny");
  const table = page.getByRole("table", { name: "Class table" });
  const tile = table.getByRole("button", { name: /Penny Algorithms.*IB-405/ }).first();
  await expect(tile).toBeVisible();

  // The next list carries Penny's row with a wrongly typed allows_me: the whole list is
  // undecodable, so the existing pen pals stay and the new ETag is not stored.
  state.list = state.list.map(entry => entry.id === pennyId
    ? { ...entry, allows_me_wrong_type: true } : entry);
  state.etag = '"v2"';
  const v1ReadsBefore = state.requests.filter(r => r.url === "/v4/pen-pals" && r.ifNoneMatch === '"v1"').length;
  await requestSync(page);
  await expect.poll(() => state.requests.filter(r => r.url === "/v4/pen-pals" && r.ifNoneMatch === '"v1"').length)
    .toBeGreaterThan(v1ReadsBefore);
  await expect(tile).toBeVisible();
  await expect(page.getByRole("button", { name: "Switch class table" })).toHaveText("Penny");
  const people: { nickname: string; terms: { courseNos?: string[] }[]; penPal?: { pairingId: string } }[] =
    await page.evaluate(() => window.tigerDuck.getImportedTimetables());
  const penny = people.find(person => person.penPal?.pairingId === pennyId);
  expect(penny).toBeDefined();
  expect(penny!.terms.flatMap(term => term.courseNos ?? [])).toContain("CS1010001");

  // A later valid list still applies (and its read proves the "v2" ETag was never stored).
  state.list = state.list.filter(entry => entry.id !== pennyId);
  state.etag = '"v3"';
  await requestSync(page);
  await expect(page.getByRole("button", { name: "Switch class table" })).toHaveText("FIXTURE-STUDENT");
  expect(state.requests.some(request => request.ifNoneMatch === '"v2"')).toBe(false);
});

test("dropping the only pen pal removes them from the open class table page without a reload", async ({
  page, schoolHandler, backendHandler,
}) => {
  const state = twoPenPalBackend();
  state.list = [state.list[0]];
  backendHandler.respond = penPalBackend(state);
  schoolHandler.respond = schoolWithPenPalCourses();
  await expect(await signInToSchool(page)).toHaveCount(0);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await expect.poll(() => state.requests.filter(r => r.url === `/v4/pen-pals/${pennyId}/class-table`).length)
    .toBeGreaterThan(0);
  await choosePerson(page, "Penny");
  const table = page.getByRole("table", { name: "Class table" });
  const tile = table.getByRole("button", { name: /Penny Algorithms.*IB-405/ }).first();
  await expect(tile).toBeVisible();
  await tile.click();
  await expect(page.locator(".course-detail-panel")).toContainText("Penny Algorithms");

  state.list = [];
  state.etag = '"v2"';
  await requestSync(page);
  await expect(page.locator(".course-detail-panel")).toHaveCount(0);
  await expect(table.getByRole("button", { name: /Penny Algorithms/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Switch class table" })).toHaveCount(0);
  await expect(table.getByRole("button", { name: /Software Eng/ }).first()).toBeVisible();
});

test("course changes cached for one account do not leak to the next account", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  const state = twoPenPalBackend();
  state.changes = [roomChange(1, "CS1010001", "ZZ-222")];
  backendHandler.respond = withTeachingTerm("1151", penPalBackend(state));
  schoolHandler.respond = fakeTimetable("Software Engineering", {
    studentIds: ["FIXTURE-STUDENT", "B00015991"],
    importedCourse: (_semester, courseNo) => ({
      CourseName: `${courseNo} Lecture`, Node: courseNo === "MA1010001" ? "T2" : "M1", ClassRoomNo: "IB-405",
    }),
  });
  await page.clock.setFixedTime(new Date("2026-07-19T17:00:00Z"));
  await expect(await signInToSchool(page)).toHaveCount(0);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await choosePerson(page, "Penny");
  const table = page.getByRole("table", { name: "Class table" });
  await expect(table.getByRole("button", { name: /CS1010001 Lecture.*ZZ-222/ }).first()).toBeVisible();

  const button = await signOutButton(desktop, page);
  await button.click();
  await button.page().getByRole("alertdialog", { name: "Sign out" })
    .getByRole("button", { name: "Sign out" }).click();
  state.list = [];
  state.etag = '"v2"';
  state.changeRequests.length = 0;
  await expect(await signInToSchool(page, { studentId: "B00015991" })).toHaveCount(0);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await expect.poll(() => state.changeRequests.length).toBeGreaterThan(0);
  expect(state.changeRequests.every(request => !request.courses.includes("CS1010001") &&
    !request.courses.includes("MA1010001"))).toBe(true);
  const cached = await page.evaluate(() => window.tigerDuck.getCachedCourseChanges());
  expect(cached?.changes.some(change => change.course_no === "CS1010001")).not.toBe(true);
  await expect(table.getByRole("button", { name: /ZZ-222/ })).toHaveCount(0);
});
