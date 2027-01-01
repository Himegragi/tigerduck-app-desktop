import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import type { RequestListener } from "node:http";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/network";
import { fakeEmptyTigerSync } from "./fixtures/tigersync";
import { signOutButton } from "./fixtures/settings";
import { signInToSchool } from "./fixtures/sign-in";
import { fakeTimetable } from "./fixtures/timetable";
import { desktopProfilePath, withDesktop } from "./fixtures/electron";

test.use({
  systemLanguages: ["en-US"],
  desktopOptions: async ({ desktopOptions }, use) => {
    await use({ ...desktopOptions, testKeystore: "available" });
  },
});

const pennyId = "0b6f2b0e-52c7-4b0c-9e0f-6a1f4c1d2e3f";
const hanaId = "1c7a3c1f-63d8-4c1d-af10-7b2a5d2e3f40";
const t1 = "2026-12-09T02:00:00.000Z";
const t2 = "2026-12-10T02:00:00.000Z";

interface ListedPenPal {
  id: string;
  student_id: string;
  name: string;
  class_table_version?: string;
}

type Doc = Record<string, unknown>;

interface Backend {
  list: ListedPenPal[];
  etag: string;
  doc: Doc | undefined;
  revision: number;
  puts: { document: Doc; base_revision: unknown }[];
  failPuts: number;
  /** Answers PUTs with 200 {} and records nothing, like a backend that lost the write. */
  ackBlank?: boolean;
  blankAcks: number;
  conflictOnce?: () => void;
  requests: string[];
}

function listed(entry: ListedPenPal) {
  return {
    id: entry.id,
    student_id: entry.student_id,
    name: entry.name,
    paired_at: "2026-12-09T01:45:00.000Z",
    allows_me: { live_class_table: true, clubs: false, assignments: false },
    i_allow: { live_class_table: true, clubs: false, assignments: false },
    paused: false,
    paused_by: null,
    versions: { class_table: entry.class_table_version ?? "a1", clubs: "0", assignments: "0" },
  };
}

function backend(state: Backend) {
  const routes: RequestListener = (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const json = (value: unknown, etag?: string) => {
      request.resume();
      response.writeHead(200, { "content-type": "application/json", ...(etag ? { etag } : {}) })
        .end(JSON.stringify(value));
    };
    if (url.pathname === "/v4/pen-pals") {
      state.requests.push("GET /v4/pen-pals");
      if (request.headers["if-none-match"] === state.etag) {
        request.resume();
        return response.writeHead(304).end();
      }
      return json({ pen_pals: state.list.map(listed), last_sharing_device: true, version: state.etag }, state.etag);
    }
    if (url.pathname === "/v4/settings/pen_pals") {
      if (request.method === "GET") {
        state.requests.push("GET /v4/settings/pen_pals");
        if (!state.doc) {
          request.resume();
          return response.writeHead(404, { "content-type": "application/json" })
            .end(JSON.stringify({ error: "settings_document_not_found" }));
        }
        return json({ document: state.doc, revision: state.revision });
      }
      const chunks: Buffer[] = [];
      request.on("data", chunk => chunks.push(chunk as Buffer));
      request.on("end", () => {
        let body: { document?: Doc; base_revision?: unknown } = {};
        try {
          body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as typeof body;
        } catch { /* keep empty */ }
        const reply = (code: number, value: unknown) => {
          response.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(value));
        };
        if (state.failPuts > 0) {
          state.failPuts -= 1;
          return reply(503, { error: "fixture_unavailable" });
        }
        if (state.conflictOnce) {
          const mutate = state.conflictOnce;
          state.conflictOnce = undefined;
          mutate();
          return reply(409, { server: { document: state.doc, revision: state.revision } });
        }
        if (state.ackBlank) {
          state.blankAcks += 1;
          return reply(200, {});
        }
        const expected = state.doc ? state.revision : null;
        if (body.base_revision !== expected) {
          return reply(409, { server: { document: state.doc ?? {}, revision: state.revision } });
        }
        state.doc = body.document ?? {};
        state.revision += 1;
        state.puts.push({ document: state.doc, base_revision: body.base_revision });
        return reply(200, { revision: state.revision });
      });
      return;
    }
    const table = url.pathname.match(/^\/v4\/pen-pals\/([^/]+)\/class-table$/);
    if (table) {
      return json({
        terms: [{ semester: "1151", courses: [{ course_no: "CS1010001", color: "#D35400" }] }],
        version: "a1",
      });
    }
    request.resume();
    response.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ error: "pen_pal_not_found" }));
  };
  const fake = fakeEmptyTigerSync({}, routes);
  const wrapped: RequestListener = (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    // The shared fixture answers an unwritten pen_pals document itself; this suite holds one.
    if (url.pathname === "/v4/settings/pen_pals") return routes(request, response);
    return fake(request, response);
  };
  return wrapped;
}

function state(doc?: Doc): Backend {
  return {
    list: [
      { id: pennyId, student_id: "B20000001", name: "Penny" },
      { id: hanaId, student_id: "B20000002", name: "Hana" },
    ],
    etag: '"v1"',
    doc,
    revision: doc ? 3 : 0,
    puts: [],
    failPuts: 0,
    blankAcks: 0,
    requests: [],
  };
}

async function openPeople(page: Page) {
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  const switcher = page.getByRole("button", { name: "Switch class table" });
  await expect.poll(async () => (await page.evaluate(() => window.tigerDuck.getImportedTimetables())).length,
    { timeout: 15_000 }).toBeGreaterThan(0);
  await expect(switcher).toBeVisible();
  return switcher;
}

async function choosePerson(page: Page, name: string) {
  await page.getByRole("button", { name: "Switch class table" }).click();
  await page.getByRole("menuitemradio", { name, exact: true }).click();
}

async function requestSync(page: Page) {
  await page.evaluate(() => window.tigerDuck.requestTigerSync());
}

async function renameShown(page: Page, draft: string) {
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  const dialog = page.getByRole("dialog", { name: "Rename" });
  await dialog.getByRole("textbox").fill(draft);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
}

function entry(doc: Doc | undefined, id: string) {
  const penPals = (doc?.pen_pals ?? {}) as Record<string, Record<string, string>>;
  return penPals[id] ?? {};
}

test("another device's own nickname, nicknames, sections and order show in the title and menu, and a cleared own nickname falls back", async ({
  page, schoolHandler, backendHandler,
}) => {
  const st = state({
    pen_pals: {
      [pennyId]: { nickname: "Pen", nickname_at: t1, section: "other", section_at: t1 },
      [hanaId]: { nickname: "Hana-chan", nickname_at: t1, section: "longPressMenu", section_at: t1 },
      // An entry for a pairing this device does not know is kept as it came.
      "9fffffff-0000-4000-8000-000000000000": { nickname: "Ghost", nickname_at: t1 },
    },
    order: { ids: [hanaId, pennyId], at: t1 },
    own: { nickname: "Me Myself", nickname_at: t1 },
  });
  backendHandler.respond = backend(st);
  schoolHandler.respond = fakeTimetable("Software Engineering", {
    importedCourse: (_semester, courseNo) => ({
      CourseName: `${courseNo} Lecture`, Node: "M1", ClassRoomNo: "IB-405", CreditPoint: 3,
    }),
  });
  await expect(await signInToSchool(page)).toHaveCount(0);
  const switcher = await openPeople(page);

  // The student's own nickname is the title while their own table is shown, and the menu's user entry.
  await expect(switcher).toHaveText("Me Myself");
  await switcher.click();
  await expect(page.getByRole("menuitemradio", { name: "Me Myself", exact: true })).toBeVisible();
  await expect(page.getByRole("menuitemradio", { name: "FIXTURE-STUDENT", exact: true })).toHaveCount(0);
  // Section: the longPressMenu pen pal is listed directly, the other-section one only under Other.
  await expect(page.getByRole("menuitemradio", { name: "Hana-chan", exact: true })).toBeVisible();
  await expect(page.getByRole("menuitemradio", { name: "Pen", exact: true })).toHaveCount(0);
  await page.getByRole("menuitem", { name: "Other" }).click();
  await expect(page.getByRole("menuitemradio", { name: "Pen", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");

  // Choosing the pen pal puts its document nickname in the title.
  await choosePerson(page, "Hana-chan");
  await expect(switcher).toHaveText("Hana-chan");

  // Another device clears the own nickname: the student ID is shown again (Mac fallback).
  st.doc = {
    ...(st.doc ?? {}),
    own: { nickname: "", nickname_at: t2 },
  };
  st.revision += 1;
  await requestSync(page);
  await choosePerson(page, "FIXTURE-STUDENT");
  await expect(switcher).toHaveText("FIXTURE-STUDENT");
});

test("renaming a pen pal here stamps the document, clearing restores the backend name, and no delete is offered", async ({
  page, schoolHandler, backendHandler,
}) => {
  const st = state();
  backendHandler.respond = backend(st);
  schoolHandler.respond = fakeTimetable("Software Engineering", {
    importedCourse: (_semester, courseNo) => ({
      CourseName: `${courseNo} Lecture`, Node: "M1", ClassRoomNo: "IB-405", CreditPoint: 3,
    }),
  });
  await expect(await signInToSchool(page)).toHaveCount(0);
  const switcher = await openPeople(page);
  await choosePerson(page, "Penny");

  await page.getByRole("button", { name: "More actions" }).click();
  await expect(page.getByRole("menuitem", { name: "Remove class table" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await renameShown(page, "Plymouth");
  await expect(switcher).toHaveText("Plymouth");
  await expect.poll(() => entry(st.doc, pennyId).nickname).toBe("Plymouth");
  expect(entry(st.doc, pennyId).nickname_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  const people = await page.evaluate(() => window.tigerDuck.getImportedTimetables());
  expect(people.find(person => person.penPal?.pairingId === pennyId)?.nickname).toBe("Plymouth");

  // Clearing the field writes an empty stamped nickname; the backend name shows again.
  await renameShown(page, "");
  await expect(switcher).toHaveText("Penny");
  await expect.poll(() => entry(st.doc, pennyId).nickname).toBe("");
  expect(entry(st.doc, pennyId).nickname_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
});

test("a 409 on the document write merges the other device's single-field change and keeps both", async ({
  page, schoolHandler, backendHandler,
}) => {
  const st = state();
  backendHandler.respond = backend(st);
  schoolHandler.respond = fakeTimetable("Software Engineering", {
    importedCourse: (_semester, courseNo) => ({
      CourseName: `${courseNo} Lecture`, Node: "M1", ClassRoomNo: "IB-405", CreditPoint: 3,
    }),
  });
  await expect(await signInToSchool(page)).toHaveCount(0);
  const switcher = await openPeople(page);
  await choosePerson(page, "Penny");
  // Another device names Hana first; our write collides and must merge once more.
  st.conflictOnce = () => {
    st.doc = {
      pen_pals: { [hanaId]: { nickname: "Hana-chan", nickname_at: t2, section: "rotation", section_at: t2 } },
      own: { nickname: "Me Myself", nickname_at: t2 },
    };
    st.revision += 1;
  };
  await renameShown(page, "Plymouth");
  await expect.poll(() => entry(st.doc, pennyId).nickname).toBe("Plymouth");
  expect(entry(st.doc, hanaId).nickname).toBe("Hana-chan");
  expect(((st.doc?.own ?? {}) as Record<string, string>).nickname).toBe("Me Myself");

  await requestSync(page);
  await switcher.click();
  await expect(page.getByRole("menuitemradio", { name: "Plymouth", exact: true })).toBeVisible();
  await expect(page.getByRole("menuitemradio", { name: "Hana-chan", exact: true })).toBeVisible();
  await expect(page.getByRole("menuitemradio", { name: "Me Myself", exact: true })).toBeVisible();
});

test("an offline pen-pal rename is queued, survives a restart, and an ended pairing does not resurrect", async ({
  page, desktop, desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  const st = state();
  backendHandler.respond = backend(st);
  schoolHandler.respond = fakeTimetable("Software Engineering", {
    importedCourse: (_semester, courseNo) => ({
      CourseName: `${courseNo} Lecture`, Node: "M1", ClassRoomNo: "IB-405", CreditPoint: 3,
    }),
  });
  await expect(await signInToSchool(page)).toHaveCount(0);
  const switcher = await openPeople(page);
  await choosePerson(page, "Penny");

  st.failPuts = 10;
  await renameShown(page, "Plymouth");
  await expect(switcher).toHaveText("Plymouth");
  expect(entry(st.doc, pennyId).nickname).toBeUndefined();
  await desktop.close();
  st.failPuts = 0;

  await withDesktop(async app => {
    const reopened = await app.firstWindow();
    await reopened.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
    await expect(reopened.getByRole("button", { name: "Switch class table" })).toBeVisible();
    await expect.poll(() => entry(st.doc, pennyId).nickname).toBe("Plymouth");
    const people = await reopened.evaluate(() => window.tigerDuck.getImportedTimetables());
    expect(people.find(person => person.penPal?.pairingId === pennyId)?.nickname).toBe("Plymouth");

    // The pairing ends on the backend: the pen pal leaves and stays gone despite its document entry.
    st.list = st.list.filter(penPal => penPal.id !== pennyId);
    st.etag = '"v2"';
    await reopened.evaluate(() => window.tigerDuck.requestTigerSync());
    await expect.poll(async () => (await reopened.evaluate(() => window.tigerDuck.getImportedTimetables()))
      .some(person => person.penPal?.pairingId === pennyId)).toBe(false);
    await reopened.evaluate(() => window.tigerDuck.requestTigerSync());
    await reopened.waitForTimeout(500);
    const after = await reopened.evaluate(() => window.tigerDuck.getImportedTimetables());
    expect(after.some(person => person.penPal?.pairingId === pennyId)).toBe(false);
  }, testInfo, desktopOptions);
});

test("same display names stay distinct pairings, and the document never crosses to another account", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  const samA = "2b6f2b0e-52c7-4b0c-9e0f-6a1f4c1d2e3f";
  const samB = "3b6f2b0e-52c7-4b0c-9e0f-6a1f4c1d2e3f";
  const st = state({
    pen_pals: {},
    own: { nickname: "First Account", nickname_at: t1 },
  });
  st.list = [
    { id: samA, student_id: "B20000011", name: "Sam" },
    { id: samB, student_id: "B20000012", name: "Sam" },
  ];
  backendHandler.respond = backend(st);
  schoolHandler.respond = fakeTimetable("Software Engineering", {
    studentIds: ["FIXTURE-STUDENT", "B00015991"],
    importedCourse: (_semester, courseNo) => ({
      CourseName: `${courseNo} Lecture`, Node: "M1", ClassRoomNo: "IB-405", CreditPoint: 3,
    }),
  });
  await expect(await signInToSchool(page)).toHaveCount(0);
  const switcher = await openPeople(page);
  await expect(switcher).toHaveText("First Account");

  // The first Sam is renamed; the second Sam keeps its name (entries key by pairing ID).
  await switcher.click();
  await page.getByRole("menuitemradio", { name: "Sam", exact: true }).first().click();
  await renameShown(page, "Sammy");
  await expect(switcher).toHaveText("Sammy");
  await expect.poll(() => entry(st.doc, samA).nickname).toBe("Sammy");
  expect(entry(st.doc, samB).nickname).toBeUndefined();
  await switcher.click();
  await expect(page.getByRole("menuitemradio", { name: "Sam", exact: true })).toBeVisible();

  // Another account signs in on the same device: the first account's people and own
  // nickname must never be shown for it. (The fixture's backend user is always the first
  // student, so the second account's own pass cannot complete here — as in #216's
  // sign-out test, only non-exposure is asserted.)
  const button = await signOutButton(desktop, page);
  await button.click();
  await button.page().getByRole("alertdialog", { name: "Sign out" })
    .getByRole("button", { name: "Sign out" }).click();
  await expect(await signInToSchool(page, { studentId: "B00015991" })).toHaveCount(0);
  await requestSync(page);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.waitForTimeout(1_000);
  expect(await page.evaluate(() => window.tigerDuck.getImportedTimetables())).toEqual([]);
  expect(await page.evaluate(() => window.tigerDuck.getOwnNickname())).toBe("");
  await expect(page.getByRole("button", { name: "Switch class table" })).toHaveCount(0);
});

// #219 correction (P3): confirming sign-out promises unsynced data will be deleted, so the
// account-scoped pen_pals document and its queued changes must be forgotten with the sign-out,
// independently of TigerSync/backend availability — a later sign-in must not show the discarded
// edit, and must not POST/PUT it once the settings endpoint answers again.
test("signing out after an unsent name edit then signing back in discards the edit and re-fetches the server names", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  const st = state({
    own: { nickname: "My Old Name", nickname_at: t1 },
    pen_pals: { [pennyId]: { nickname: "On Server", nickname_at: t1 } },
  });
  const routes = backend(st);
  let held = false;
  let ignored = 0;
  backendHandler.respond = (req, res) => {
    if (held && req.url === "/v4/settings/pen_pals") {
      ignored++;
      req.resume();
      return res.writeHead(503).end();
    }
    return routes(req, res);
  };
  schoolHandler.respond = fakeTimetable("Software Engineering", {
    importedCourse: (_semester, courseNo) => ({
      CourseName: `${courseNo} Lecture`, Node: "M1", ClassRoomNo: "IB-405", CreditPoint: 3,
    }),
  });
  await expect(await signInToSchool(page)).toHaveCount(0);
  const first = await openPeople(page);
  await expect(first).toHaveText("My Old Name");
  await choosePerson(page, "On Server");

  // While writes fail, a rename queues offline but never reaches the server.
  st.failPuts = 90;
  await renameShown(page, "Offline Edit");
  await expect(first).toHaveText("Offline Edit");
  expect(entry(st.doc, pennyId).nickname).toBe("On Server");

  const button = await signOutButton(desktop, page);
  await button.click();
  const dialog = button.page().getByRole("alertdialog", { name: "Sign out" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Data not synced with TigerSync will be deleted.");
  await dialog.getByRole("button", { name: "Sign out" }).click();

  // Sign back into the same account with the pen_pals settings endpoint unavailable:
  // nothing of the discarded local document may show.
  held = true;
  st.failPuts = 0;
  await page.getByRole("switch", { name: "Enable TigerSync", exact: true }).check();
  await expect(await signInToSchool(page)).toHaveCount(0);
  const next = await openPeople(page);
  await expect.poll(() => ignored).toBeGreaterThan(0);
  await expect(next).toHaveText("FIXTURE-STUDENT");
  await expect(page.evaluate(() => window.tigerDuck.getOwnNickname())).resolves.toBe("");
  await next.click();
  await expect(page.getByRole("menuitemradio", { name: "Offline Edit", exact: true })).toHaveCount(0);
  await expect(page.getByRole("menuitemradio", { name: "On Server", exact: true })).toHaveCount(0);
  await expect(page.getByRole("menuitemradio", { name: "Penny", exact: true })).toBeVisible();
  await page.getByRole("menuitemradio", { name: "Penny", exact: true }).click();
  await expect(next).toHaveText("Penny");
  expect(entry(st.doc, pennyId).nickname).toBe("On Server");

  // When the endpoint answers, the synced server names are re-fetched and shown, and the
  // discarded edit is never written.
  held = false;
  await requestSync(page);
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect.poll(() => entry(st.doc, pennyId).nickname).toBe("On Server");
  await expect.poll(() => page.evaluate(() => window.tigerDuck.getOwnNickname())).toBe("My Old Name");
  await requestSync(page);
  await expect.poll(() => st.puts.some(put => JSON.stringify(put.document).includes("Offline Edit"))).toBe(false);
  expect(entry(st.doc, pennyId).nickname).toBe("On Server");
  await next.click();
  await expect(page.getByRole("menuitemradio", { name: "On Server", exact: true })).toBeVisible();
  await expect(page.getByRole("menuitemradio", { name: "Offline Edit", exact: true })).toHaveCount(0);
});

// Strengthened cross-account coverage (from obs219 two2): both accounts actually sync, each
// seeing and saving only its own document. This passes on the unchanged #219 baseline too;
// sensitivity is shown separately by mutating the product's owner check.
test("both students sync and the second sees and saves only their own pen pal document", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  const a = state({
    own: { nickname: "First Account", nickname_at: t1 },
    pen_pals: { [pennyId]: { nickname: "Old Friend", nickname_at: t1 } },
  });
  a.list = [a.list[0]];
  const b = state({
    own: { nickname: "Second Account", nickname_at: t1 },
    pen_pals: { [hanaId]: { nickname: "New Friend", nickname_at: t1 } },
  });
  b.list = [b.list[1]];
  const routeA = backend(a);
  const routeB = backend(b);
  backendHandler.respond = async (req, res) => {
    if (req.method === "POST" && req.url === "/v4/auth/login") {
      const chunks: Buffer[] = [];
      for await (const part of req) chunks.push(part as Buffer);
      const { student_id } = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { student_id: string };
      const second = student_id === "B00015991";
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
        access_token: second ? "fixture-b" : "fixture-a", refresh_token: "fixture-refresh-token",
        token_type: "Bearer", expires_in: 3600,
        user: { id: second ? "user-b" : "user-a", student_id, display_name: null },
        device_id: "fixture-server-device",
      }));
      return;
    }
    return (req.headers.authorization === "Bearer fixture-b" ? routeB : routeA)(req, res);
  };
  schoolHandler.respond = fakeTimetable("Software Engineering", {
    studentIds: ["FIXTURE-STUDENT", "B00015991"],
    importedCourse: (_semester, courseNo) => ({
      CourseName: `${courseNo} Lecture`, Node: "M1", ClassRoomNo: "IB-405", CreditPoint: 3,
    }),
  });
  await expect(await signInToSchool(page)).toHaveCount(0);
  const first = await openPeople(page);
  await expect(first).toHaveText("First Account");
  await choosePerson(page, "Old Friend");
  await renameShown(page, "Edited A");
  await expect.poll(() => entry(a.doc, pennyId).nickname).toBe("Edited A");
  const aSends = a.puts.length;

  const button = await signOutButton(desktop, page);
  await button.click();
  await button.page().getByRole("alertdialog", { name: "Sign out" })
    .getByRole("button", { name: "Sign out" }).click();
  await page.getByRole("switch", { name: "Enable TigerSync", exact: true }).check();
  await expect(await signInToSchool(page, { studentId: "B00015991" })).toHaveCount(0);
  const next = await openPeople(page);
  await expect(next).toHaveText("Second Account");
  await next.click();
  await expect(page.getByRole("menuitemradio", { name: /Old Friend|Edited A|First Account/ })).toHaveCount(0);
  await page.getByRole("menuitemradio", { name: "New Friend", exact: true }).click();
  await renameShown(page, "Edited B");
  await expect.poll(() => entry(b.doc, hanaId).nickname).toBe("Edited B");
  expect(JSON.stringify(b.puts)).not.toContain(pennyId);
  expect(JSON.stringify(b.puts)).not.toContain("First Account");
  expect(JSON.stringify(b.puts)).not.toContain("Old Friend");
  expect(a.puts.length).toBe(aSends);
});

// Mac `SettingsDocumentClient.write` requires a revision in a successful PUT answer: a
// 200 {} that recorded nothing must leave the rename queued and retried, not adopted.
test("a document write answered without a revision stays queued and is retried", async ({
  page, schoolHandler, backendHandler,
}) => {
  const st = state();
  backendHandler.respond = backend(st);
  schoolHandler.respond = fakeTimetable("Software Engineering", {
    importedCourse: (_semester, courseNo) => ({
      CourseName: `${courseNo} Lecture`, Node: "M1", ClassRoomNo: "IB-405", CreditPoint: 3,
    }),
  });
  await expect(await signInToSchool(page)).toHaveCount(0);
  const switcher = await openPeople(page);
  await choosePerson(page, "Penny");

  st.ackBlank = true;
  await renameShown(page, "Plymouth");
  await expect(switcher).toHaveText("Plymouth");
  await expect.poll(() => st.blankAcks, { timeout: 15_000 }).toBeGreaterThan(0);
  expect(entry(st.doc, pennyId).nickname).toBeUndefined();

  // The next pass retries the queued rename; a properly acknowledged write lands it.
  st.ackBlank = false;
  await requestSync(page);
  await expect.poll(() => entry(st.doc, pennyId).nickname, { timeout: 15_000 }).toBe("Plymouth");
});

// The pen_pals document is an account-owned snapshot: it lives in the shared personal
// caches, so the sign-out clear forgets it, and the legacy standalone file is migrated
// away at startup instead of surviving as a stale copy.
test("the pen pal document lives in the personal caches and the legacy file is migrated away", async ({
  desktop, desktopOptions, page, schoolHandler, backendHandler,
}, testInfo) => {
  const st = state({ own: { nickname: "Me Myself", nickname_at: t1 } });
  backendHandler.respond = backend(st);
  schoolHandler.respond = fakeTimetable("Software Engineering", {
    importedCourse: (_semester, courseNo) => ({
      CourseName: `${courseNo} Lecture`, Node: "M1", ClassRoomNo: "IB-405", CreditPoint: 3,
    }),
  });
  await expect(await signInToSchool(page)).toHaveCount(0);
  await openPeople(page);
  const registered = desktopProfilePath(testInfo, "feature-cache/personal/tigersync/pen-pals.json");
  const legacy = desktopProfilePath(testInfo, "pen-pals-document.json");
  await expect.poll(() => existsSync(registered), { timeout: 15_000 }).toBe(true);
  expect(existsSync(legacy)).toBe(false);

  // Sign out (the shared clear forgets the registered document), then leave only a
  // legacy-format file behind, as an older build would have on disk.
  const button = await signOutButton(desktop, page);
  await button.click();
  await button.page().getByRole("alertdialog", { name: "Sign out" })
    .getByRole("button", { name: "Sign out" }).click();
  // The sign-in screen returns once the clear has ended.
  await expect(page.getByRole("textbox", { name: "Student ID" })).toBeVisible();
  expect(existsSync(registered)).toBe(false);
  await writeFile(legacy, JSON.stringify({
    data: {
      owner: createHash("sha256").update("FIXTURE-STUDENT").digest("hex"),
      document: { pen_pals: {}, own: { nickname: "Legacy Me", nickname_at: t2 } },
      unsent: false,
    },
    lastUpdatedAt: new Date().toISOString(),
  }), "utf8");
  await desktop.close();

  await withDesktop(async app => {
    const reopened = await app.firstWindow();
    await reopened.getByRole("switch", { name: "Enable TigerSync", exact: true }).check();
    await expect(await signInToSchool(reopened)).toHaveCount(0);
    await expect.poll(() => pageOwnNickname(reopened), { timeout: 15_000 }).toBe("Legacy Me");
    await expect.poll(() => existsSync(legacy), { timeout: 15_000 }).toBe(false);
    expect(existsSync(registered)).toBe(true);
  }, testInfo, desktopOptions);
});

async function pageOwnNickname(page: Page) {
  return page.evaluate(() => window.tigerDuck.getOwnNickname());
}
