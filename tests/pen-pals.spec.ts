import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/network";
import { fakeEmptyTigerSync } from "./fixtures/tigersync";
import { signOutButton } from "./fixtures/settings";
import { signInToSchool } from "./fixtures/sign-in";
import { fakeTimetable } from "./fixtures/timetable";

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
}

interface PenPalBackend {
  list: ListedPenPal[];
  etag: string;
  tables: Record<string, { version: string; courses: { course_no: string; color: string | null }[] }>;
  requests: { method?: string; url: string; ifNoneMatch?: string }[];
  gateClassTable?: Promise<void>;
  releaseGate?: () => void;
  terms?: Record<string, { semester: string; courses: { course_no: string; color: string | null }[] }[]>;
}

function listedPenPal(entry: ListedPenPal) {
  return {
    id: entry.id,
    student_id: entry.student_id,
    name: entry.name,
    paired_at: "2026-12-09T01:45:00.000Z",
    allows_me: {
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
    const table = url.pathname.match(/^\/v4\/pen-pals\/([^/]+)\/class-table$/);
    if (table) {
      record();
      const held = state.tables[table[1]];
      if (!held) {
        request.resume();
        return response.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ error: "pen_pal_not_found" }));
      }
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
  };
}

function schoolWithPenPalCourses() {
  return fakeTimetable("Software Engineering", {
    importedCourse: (_semester, courseNo) => ({
      CourseName: courseNo === "CS1010001" ? "Penny Algorithms" : `${courseNo} Lecture`,
      Node: "M1",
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

  // A read-only pen pal offers neither rename nor delete-user.
  await page.getByRole("button", { name: "More actions" }).click();
  await expect(page.getByRole("menuitem", { name: "Delete user" })).toHaveCount(0);
  await expect(page.getByRole("menuitem", { name: "Rename" })).toHaveCount(0);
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
  expect(state.requests.filter(r => r.url.endsWith("/class-table"))).toHaveLength(reads);

  const switcher = page.getByRole("button", { name: "Switch class table" });
  await switcher.click();
  await expect(page.getByRole("menuitemradio", { name: /Penny/ }).locator("[data-pen-pal-mark='paused']")).toBeVisible();
  await expect(page.getByRole("menuitemradio", { name: /Hana/ }).locator("[data-pen-pal-mark='frozen']")).toBeVisible();
  await page.getByRole("menuitemradio", { name: /Penny/ }).click();
  await expect(page.getByRole("table", { name: "Class table" }).getByRole("button", { name: /Penny Algorithms/ }).first())
    .toBeVisible();

  await page.evaluate(() => window.tigerDuck.setTigerSyncPreferences({ cloud_sync_enabled: false }));
  await expect.poll(async () => (await page.evaluate(() => window.tigerDuck.getImportedTimetables()))
    .some(person => person.penPal)).toBe(false);
  await expect(page.getByRole("button", { name: "Switch class table" })).toHaveCount(0);
});

test("an imported copy stays separate from pen pals and keeps its own delete", async ({
  page, schoolHandler, backendHandler,
}) => {
  const state = twoPenPalBackend();
  backendHandler.respond = penPalBackend(state);
  schoolHandler.respond = schoolWithPenPalCourses();
  await expect(await signInToSchool(page)).toHaveCount(0);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await expect.poll(() => state.requests.filter(r => r.url === `/v4/pen-pals/${pennyId}/class-table`).length)
    .toBeGreaterThan(0);

  const png = readFileSync(resolve(__dirname, "fixtures/share-codes/ONE_TERM.png.base64"), "ascii");
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.getByRole("button", { name: "Add class table" }).click(),
  ]);
  await chooser.setFiles({ name: "ONE_TERM.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  const dialog = page.getByRole("dialog", { name: "Add class table" });
  await dialog.getByRole("textbox").fill("Alex");
  await dialog.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page.getByRole("button", { name: "Switch class table" })).toHaveText("Alex");

  let people = await page.evaluate(() => window.tigerDuck.getImportedTimetables());
  expect(people.map(person => person.nickname).sort()).toEqual(["Alex", "Hana", "Penny"]);
  expect(people.find(person => person.nickname === "Alex")?.penPal).toBeUndefined();
  expect(people.find(person => person.nickname === "Penny")?.penPal).toBeDefined();

  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Delete user" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
  people = await page.evaluate(() => window.tigerDuck.getImportedTimetables());
  expect(people.map(person => person.nickname).sort()).toEqual(["Hana", "Penny"]);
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

test("removing the shown pen pal term shows empty for Penny and closes its details, not the own table", async ({
  page, schoolHandler, backendHandler,
}) => {
  const state = twoPenPalBackend();
  state.terms = {
    [pennyId]: [
      { semester: "1151", courses: [{ course_no: "CS1010001", color: "#D35400" }] },
      { semester: "1152", courses: [{ course_no: "MA1010001", color: null }] },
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
});
