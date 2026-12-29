import { text } from "node:stream/consumers";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { desktopProfilePath, withDesktop } from "./fixtures/electron";
import type { RequestListener } from "node:http";
import type { Page } from "@playwright/test";
import { stat } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "./fixtures/network";
import { withFakeTigerDuckLogin } from "./fixtures/school-login";
import { signOutButton } from "./fixtures/settings";
import { signInToSchool } from "./fixtures/sign-in";
import { decodeTimetableShare } from "../src/shared/timetable-share";
import { withTeachingTerm } from "./fixtures/course-changes";
import { fakeTimetable, timetableCourseNo, timetableSemester } from "./fixtures/timetable";

test.use({
  systemLanguages: ["en-US"],
  // Restart tests need the signed-in profile even on a Linux desktop without a password vault.
  desktopOptions: async ({ desktopOptions }, use) => {
    await use({ ...desktopOptions, testKeystore: "available" });
  },
});

const ownId = "B00015990";

test.beforeEach(async ({ page, backendHandler, schoolHandler }) => {
  schoolHandler.respond = fakeTimetable("Software Engineering", { studentIds: [ownId] });
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  await expect(await signInToSchool(page, { studentId: ownId })).toHaveCount(0);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
});

async function choosePerson(page: Page, name: string) {
  await page.getByRole("button", { name: "Switch class table" }).click();
  await page.getByRole("menuitemradio", { name, exact: true }).click();
}

const images = resolve(__dirname, "fixtures/share-codes");

async function selectImage(page: Page, name: string) {
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.getByRole("button", { name: "Add class table" }).click(),
  ]);
  const png = readFileSync(resolve(images, name + ".png.base64"), "ascii");
  await chooser.setFiles({ name: name + ".png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
}

// Prepared images encode the Apple ADR 0023 vectors. LONGEST_STUDENT_ID carries the
// bare packed text, as a QR scanner may receive it without the share host.
const vectors = readFileSync(resolve(images, "ClassTableShareCodeVectors.txt"), "utf8");
for (const block of vectors.split("REFUSED")[0].trim().split(/\r?\n\r?\n/).slice(1)) {
  const [name, sender, ...lines] = block.split(/\r?\n/);
  const id = sender.split(/[ ,]/)[1];
  const terms = lines.slice(0, -1).map(line => line.trim().split(/:? /));
  test(`previews the shared ${name} image`, async ({ page }) => {
    await selectImage(page, name);
    const preview = page.getByRole("dialog", { name: "Add class table" });
    await expect(preview.getByRole("textbox", { name: "Nickname" })).toHaveValue(id);
    for (const [term] of terms) await expect(preview).toContainText(term.slice(0, 3) + "-" + term[3]);
    const count = terms.reduce((total, term) => total + term.length - 1, 0);
    await expect(preview.getByText(String(count), { exact: true })).toBeVisible();
  });
}

test("TAT image previews its courses and accepts a nickname", async ({ page }) => {
  await selectImage(page, "tat");
  const preview = page.getByRole("dialog", { name: "Add class table" });
  await expect(preview.getByText("1", { exact: true })).toBeVisible();
  const nickname = preview.getByRole("textbox", { name: "Nickname" });
  await expect(nickname).toHaveValue("BOB");
  await nickname.fill("Alex");
  await expect(nickname).toHaveValue("Alex");
  await preview.getByRole("button", { name: "Cancel" }).click();
  await expect(preview).toBeHidden();
});

for (const [image, message] of [
  ["penpal", "Pair pen pals on your phone instead"],
  ["penpal-damaged", "The share code is damaged or has been changed."],
  ["damaged", "The share code is damaged or has been changed."],
  ["newer", "This share code needs a newer version of the app."],
  ["unrelated", "No class table share code was found in the image."],
  ["no-qr", "No class table share code was found in the image."],
  ["truncated-png", "No class table share code was found in the image."],
]) {
  test(`reports the ${image} image and allows another selection`, async ({ page }) => {
    await selectImage(page, image);
    const alert = page.getByRole("dialog");
    await expect(alert).toContainText(message);
    await page.keyboard.press("Escape");
    await expect(alert).toBeHidden();
    await selectImage(page, "ONE_TERM");
    await expect(alert.getByRole("textbox")).toHaveValue("B00015999");
  });
}

test("current teaching term changes reach an imported table while selection is open for next term", async ({
  page, schoolHandler, backendHandler,
}) => {
  await page.clock.setFixedTime("2026-12-07T07:00:00+08:00");
  const table = page.getByRole("table", { name: "Class table" });
  await expect(table).toContainText("Software Eng");
  schoolHandler.respond = fakeTimetable("Next semester", {
    term: "1152", courseNo: "CS5140701", studentIds: [ownId],
    importedCourse: (_term, number) => ({
      CourseName: number === "CS5140701" ? "Engineering" : "Databases",
      Node: number === "CS5140701" ? "M1" : "W3", ClassRoomNo: "IB-405",
    }),
  });
  const requests: { method?: string; body: { term: string; courses: string[] } }[] = [];
  backendHandler.respond = withFakeTigerDuckLogin(async (request, response) => {
    if (request.url === "/v4/calendar/semesters") {
      return response.end(JSON.stringify({ semesters: [{ code: "1151", start: "2026-09-01" }] }));
    }
    if (request.url !== "/v4/calendar/course-changes") return response.writeHead(404).end();
    const body = JSON.parse(await text(request));
    requests.push({ method: request.method, body });
    const imported = body.term === "1151" && body.courses.includes("CS5140701");
    return response.end(JSON.stringify({
      term: body.term, version: imported ? "imported" : "empty", unchanged: false,
      changes: imported ? [
        { id: 1, course_no: "CS5140701", kind: "room", room: "IB-709", class_days: ["2026-12-07"] },
      ] : [],
    }));
  });
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(table).toContainText("Next semester");
  await selectImage(page, "SEVERAL_TERMS_WITH_SUMMER");
  const dialog = page.getByRole("dialog", { name: "Add class table" });
  await dialog.getByRole("textbox").fill("Alex");
  await dialog.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page.getByRole("button", { name: "Switch class table" })).toHaveText("Alex");
  await expect(table).toContainText("Engineering");
  await expect.poll(() => requests).toContainEqual({
    method: "POST", body: { term: "1151", courses: ["CS5140701", "CS5164701"], kinds: ["assessment", "online"] },
  });
  await expect(table).toContainText("IB-709");
  await choosePerson(page, ownId);
  await expect(page.getByRole("button", { name: "Semester 1152" })).toBeVisible();
  await expect(table).toContainText("IB-301");
  await expect(table).not.toContainText("IB-709");
  await choosePerson(page, "Alex");
  await expect(table).toContainText("IB-709");
  expect(requests.map(({ body }) => body.term)).not.toContain("1152");
});

test("an imported timetable shares current changes without sharing identity or past courses", async ({
  page, schoolHandler, backendHandler,
}) => {
  await page.clock.setFixedTime("2026-07-20T07:00:00+08:00");
  const table = page.getByRole("table", { name: "Class table" });
  await expect(table).toContainText("Software Eng");
  schoolHandler.respond = fakeTimetable("Compiler Design", {
    term: "1151", courseNo: "CS5140701", studentIds: [ownId],
    importedCourse: () => ({ CourseName: "Engineering", Node: "W3", ClassRoomNo: "IB-405" }),
  });
  const bodies: unknown[] = [];
  backendHandler.respond = withTeachingTerm("1151", async (request, response) => {
    if (request.url !== "/v4/calendar/course-changes") return response.writeHead(404).end();
    const query = JSON.parse(await text(request));
    bodies.push(query);
    const imported = query.courses.includes("CS5164701");
    return response.end(JSON.stringify({
      term: query.term, version: imported ? "both" : "own", unchanged: false,
      changes: imported ? [
        { id: 1, course_no: "CS5164701", kind: "room", room: "IB-709", class_days: ["2026-07-22"] },
        { id: 2, course_no: "CS5140701", kind: "cancelled", class_days: ["2026-07-20"] },
      ] : [],
    }));
  });
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(table).toContainText("Compiler Design");
  await selectImage(page, "SEVERAL_TERMS_WITH_SUMMER");
  const dialog = page.getByRole("dialog", { name: "Add class table" });
  await dialog.getByRole("textbox").fill("Alex");
  await dialog.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page.getByRole("button", { name: "Switch class table" })).toHaveText("Alex");
  await expect.poll(() => bodies).toContainEqual({
    term: "1151", courses: ["CS5140701", "CS5164701"], kinds: ["assessment", "online"],
  });
  await expect(table).toContainText("IB-709");
  await expect(table).toContainText("Cancelled");
  await choosePerson(page, ownId);
  await expect(table).toContainText("Cancelled");
  await choosePerson(page, "Alex");
  bodies.length = 0;
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Remove class table" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove", exact: true }).click();
  await expect.poll(() => bodies).toContainEqual({
    term: "1151", courses: ["CS5140701"], kinds: ["assessment", "online"],
  });
  await expect(table).toContainText("IB-301");
  await expect(table).not.toContainText("Cancelled");
});

test("confirmed classmate timetable uses school details and survives restart", async ({
  page, desktop, desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  await expect(page.getByRole("button", { name: "Software Eng 王明 / Ada Lin IB-301", exact: true })).toBeVisible();
  const backendTraffic: string[] = [];
  // This imported table contains only past terms, so even its course numbers stay local.
  const backend = withTeachingTerm(timetableSemester, backendHandler.respond);
  backendHandler.respond = (request, response) => {
    backendTraffic.push(request.url ?? "");
    request.on("data", chunk => backendTraffic.push(chunk.toString()));
    return backend(request, response);
  };
  schoolHandler.respond = fakeTimetable("Software Engineering", {
    studentIds: [ownId],
    importedCourse: (semester, courseNo) => ({
      CourseName: semester === "1151" && courseNo === "CS5140701" ? "Compiler Design" : `${semester} ${courseNo}`,
      Node: "W3", ClassRoomNo: "IB-405", CreditPoint: 3,
    }),
  });
  await selectImage(page, "SEVERAL_TERMS_WITH_SUMMER");
  const dialog = page.getByRole("dialog");
  const confirm = dialog.getByRole("button", { name: "Import", exact: true });
  await dialog.getByRole("textbox").fill("  ");
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("textbox").fill("Alex");
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(page.getByRole("button", { name: "Add course", exact: true })).toHaveCount(0);
  const importedTile = page.getByRole("row").filter({ hasText: "10:20" }).getByRole("button", { name: /Compiler Design.*IB-405/ });
  await expect(importedTile).toBeVisible();
  const header = page.getByRole("main").locator("header");
  await expect(header).toContainText("115-1 · 2 courses · 6 credits");
  await importedTile.click({ button: "right" });
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(page.getByRole("menuitem", { name: "Delete", exact: true })).toHaveCount(0);
  await page.getByRole("combobox").filter({ has: page.getByRole("option", { name: "114H" }) }).selectOption({ label: "114H" });
  await expect(page.getByText("114H CS5001701")).toBeVisible();
  await expect(header).toContainText("114-H · 1 courses · 3 credits");
  await expect(page.getByText("Compiler Design")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Share class table" })).toHaveCount(0);
  await choosePerson(page, ownId);
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await desktop.evaluate(({ clipboard }) => {
    let copied = "";
    clipboard.writeText = async text => { copied = text; };
    clipboard.readText = async () => copied;
  });
  await page.getByRole("button", { name: "Share class table" }).click();
  const share = page.getByRole("dialog", { name: "Share class table" });
  await share.getByRole("button", { name: "Copy link" }).click();
  await expect(share.getByRole("status")).toHaveText("Link copied");
  const link = await desktop.evaluate(({ clipboard }) => clipboard.readText());
  expect(decodeTimetableShare(link)).toMatchObject({
    studentId: ownId, terms: [{ semester: timetableSemester, courseNos: [timetableCourseNo] }],
  });
  await share.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("button", { name: "Software Eng 王明 / Ada Lin IB-301", exact: true })).toBeVisible();
  // The reopened app can only show the classmate's courses from storage: this school refuses their lookups.
  schoolHandler.respond = fakeTimetable("Software Engineering", { studentIds: [ownId] });
  await desktop.close();
  await withDesktop(async app => {
    const reopened = await app.firstWindow();
    await reopened.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
    await choosePerson(reopened, "Alex");
    await expect(reopened.getByText("Compiler Design")).toBeVisible();
  }, testInfo, desktopOptions);
  expect(backendTraffic.join("")).not.toMatch(/CS5140701|Compiler Design|Alex|M00015998/);
});

test("person menu switches between own and the listed class tables", async ({ page, schoolHandler }) => {
  const ownTile = page.getByRole("button", { name: /Software Eng.*IB-301/ }).first();
  await expect(ownTile).toBeVisible();
  schoolHandler.respond = fakeTimetable("Software Engineering", {
    studentIds: [ownId],
    importedCourse: (_semester, courseNo) => ({ CourseName: courseNo, Node: "W3", ClassRoomNo: "IB-405" }),
  });
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  const picker = page.getByRole("button", { name: "Switch class table" });
  for (const [image, nickname] of [
    ["ONE_TERM", "Alex"], ["SEVERAL_TERMS_WITH_SUMMER", "Beth"],
    ["LONGEST_STUDENT_ID", "Chen"], ["EXPLICIT_TERMS", "Drew"],
  ]) {
    await selectImage(page, image);
    const preview = page.getByRole("dialog", { name: "Add class table" });
    await preview.getByRole("textbox").fill(nickname);
    await preview.getByRole("button", { name: "Import", exact: true }).click();
    await expect(preview).toBeHidden();
    if (nickname === "Chen") {
      await picker.click();
      await expect(page.getByRole("menuitem", { name: "Other" })).toHaveCount(0);
      await page.keyboard.press("Escape");
    }
  }
  await picker.click();
  // Mac lists every rotation entry directly with the user (#219 sections); nobody is in Other.
  for (const name of [ownId, "Alex", "Beth", "Chen", "Drew"]) {
    await expect(page.getByRole("menuitemradio", { name, exact: true })).toBeVisible();
  }
  await expect(page.getByRole("menuitem", { name: "Other" })).toHaveCount(0);
  await page.getByRole("menuitemradio", { name: "Alex" }).click();
  await expect(picker).toHaveText("Alex");
  await expect(page.getByRole("button", { name: /CS2001301.*IB-405/ })).toBeVisible();
  await picker.click();
  await page.getByRole("menuitemradio", { name: "Drew" }).click();
  await expect(picker).toHaveText("Drew");
  // Drew's newest is 1153, but they also have 1151, the semester viewed on Alex's table.
  await expect(page.getByRole("button", { name: /CS1002301.*IB-405/ })).toBeVisible();
  await expect(page.getByText("CS2001301", { exact: true })).toHaveCount(0);
  await picker.click();
  await page.getByRole("menuitemradio", { name: ownId }).click();
  await expect(picker).toHaveText(ownId);
  await expect(ownTile).toBeVisible();
});

async function importClassmate(page: Page, schoolHandler: { respond: RequestListener }, nickname = "Alex", image = "ONE_TERM") {
  // The school's answers change for the classmate only once the student's own timetable has been read.
  await expect(page.getByRole("button", { name: /Software Eng.*IB-301/ }).first()).toBeVisible();
  const school = schoolHandler.respond;
  schoolHandler.respond = (req, res) => req.url === "/QueryCourse/api//courses"
    ? res.writeHead(200, { "content-type": "application/json" }).end("[]") : school(req, res);
  try {
    await selectImage(page, image);
    const preview = page.getByRole("dialog", { name: "Add class table" });
    await preview.getByRole("textbox").fill(nickname);
    await preview.getByRole("button", { name: "Import", exact: true }).click();
    const people = page.getByRole("button", { name: "Switch class table" });
    await choosePerson(page, ownId);
    return people;
  } finally {
    schoolHandler.respond = school;
  }
}

test("removing an imported class table requires confirmation and persists after restart", async ({
  page, desktop, desktopOptions, schoolHandler,
}, testInfo) => {
  const picker = await importClassmate(page, schoolHandler, "Alex");
  await importClassmate(page, schoolHandler, "Beth", "EXPLICIT_TERMS");
  await choosePerson(page, "Alex");
  async function requestRemoval() {
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Remove class table" }).click();
    return page.getByRole("alertdialog", { name: "Remove class table Alex?" });
  }
  await (await requestRemoval()).getByRole("button", { name: "Cancel" }).click();
  await expect(picker).toHaveText("Alex");
  await (await requestRemoval()).getByRole("button", { name: "Remove", exact: true }).click();
  await expect(picker).toHaveText(ownId);
  await expect(page.getByRole("button", { name: /Software Eng.*IB-301/ }).first()).toBeVisible();
  async function checkRemaining(window: Page) {
    await window.getByRole("button", { name: "Switch class table" }).click();
    await expect(window.getByRole("menuitemradio", { name: "Alex" })).toHaveCount(0);
    await window.getByRole("menuitemradio", { name: "Beth" }).click();
    await expect(window.getByRole("button", { name: "Switch class table" })).toHaveText("Beth");
  }
  await checkRemaining(page);
  await desktop.close();
  await withDesktop(async app => {
    const reopened = await app.firstWindow();
    await reopened.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
    await checkRemaining(reopened);
  }, testInfo, desktopOptions);
});

test("reimporting a student replaces their courses only after confirmation", async ({ page, schoolHandler, desktop, desktopOptions }, testInfo) => {
  await importClassmate(page, schoolHandler);
  const read = () => page.evaluate(() => window.tigerDuck.getImportedTimetables());
  const before = await read();
  await selectImage(page, "ONE_TERM");
  const prompt = page.getByRole("dialog", { name: "Alex is already imported" });
  await prompt.getByRole("button", { name: "Cancel" }).click();
  expect(await read()).toEqual(before);
  const school = schoolHandler.respond;
  schoolHandler.respond = async (request, response) => {
    if (request.url !== "/QueryCourse/api//courses") return school(request, response);
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const { Semester, CourseNo } = JSON.parse(Buffer.concat(chunks).toString());
    response.writeHead(200).end(JSON.stringify([{ Semester, CourseNo, CourseName: "Updated lecture", Node: "M1" }]));
  };
  await selectImage(page, "ONE_TERM");
  await prompt.getByRole("button", { name: "Update" }).click();
  await expect(prompt).toBeHidden();
  const saved = await read();
  expect(saved).toHaveLength(1);
  expect(saved[0]).toMatchObject({ id: before[0].id, nickname: "Alex" });
  expect(saved[0].terms[0].courses[0].schoolName).toBe("Updated lecture");
  await desktop.close();
  await withDesktop(async app => {
    const reopened = await app.firstWindow();
    await reopened.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
    await choosePerson(reopened, "Alex");
    await expect(reopened.getByRole("table").getByText("Updated lecture").first()).toBeVisible();
    expect(await reopened.evaluate(() => window.tigerDuck.getImportedTimetables())).toEqual(saved);
  }, testInfo, desktopOptions);
});

test("More Actions opens the image picker for another class table", async ({ page, schoolHandler }) => {
  await importClassmate(page, schoolHandler);
  await choosePerson(page, "Alex");
  await page.getByRole("button", { name: "More actions", exact: true }).click();
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.getByRole("menuitem", { name: "Add class table" }).click(),
  ]);
  const png = readFileSync(resolve(images, "tat.png.base64"), "ascii");
  await chooser.setFiles({ name: "tat.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  await expect(page.getByRole("dialog").getByRole("textbox", { name: "Nickname" })).toHaveValue("BOB");
});

test("renaming a classmate updates the person picker and persists after restart", async ({
  page, desktop, desktopOptions, schoolHandler,
}, testInfo) => {
  await importClassmate(page, schoolHandler);
  await choosePerson(page, "Alex");
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  const dialog = page.getByRole("dialog", { name: "Rename" });
  const nickname = dialog.getByRole("textbox", { name: "Nickname" });
  await expect(nickname).toHaveValue("Alex");
  await nickname.fill("  ");
  await expect(dialog.getByRole("button", { name: "Save" })).toBeDisabled();
  await nickname.fill("  Sam  ");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("button", { name: "Switch class table" })).toHaveText("Sam");
  await desktop.close();
  await withDesktop(async app => {
    const reopened = await app.firstWindow();
    await reopened.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
    const picker = reopened.getByRole("button", { name: "Switch class table" });
    await picker.click();
    await expect(reopened.getByRole("menuitemradio", { name: "Alex" })).toHaveCount(0);
    await reopened.getByRole("menuitemradio", { name: "Sam" }).click();
    await expect(picker).toHaveText("Sam");
  }, testInfo, desktopOptions);
});

test("sign out warns about imported class tables, keeps them on Cancel and clears them on confirmation", async ({
  page, desktop, schoolHandler,
}) => {
  await expect(page.getByRole("button", { name: "Software Eng 王明 / Ada Lin IB-301", exact: true })).toBeVisible();
  const people = await importClassmate(page, schoolHandler);
  const button = await signOutButton(desktop, page);
  const dialog = button.page().getByRole("alertdialog", { name: "Sign out" });
  await button.click();
  await expect(dialog).toHaveAccessibleDescription("Imported class tables will be deleted too.");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await choosePerson(page, "Alex");
  await button.click();
  await dialog.getByRole("button", { name: "Sign out" }).click();
  await expect(await signInToSchool(page, { studentId: ownId })).toHaveCount(0);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await expect(page.getByRole("button", { name: "Software Eng 王明 / Ada Lin IB-301", exact: true })).toBeVisible();
  await expect(people).toHaveCount(0);
});

test.describe("switching accounts with imported class tables", () => {
  test.use({
    desktop: async ({ desktopOptions }, use, testInfo) => {
      await withDesktop(use, testInfo, { ...desktopOptions, testKeystore: "unavailable" });
    },
  });

  test("Cancel keeps the import and Change clears it for the next student", async ({ page, schoolHandler }, testInfo) => {
    await expect(page.getByRole("button", { name: "Software Eng 王明 / Ada Lin IB-301", exact: true })).toBeVisible();
    const people = await importClassmate(page, schoolHandler);
    const nextId = "B00015991";
    schoolHandler.respond = fakeTimetable("Software Engineering", {
      selectionCookie: "selection=renewed", studentIds: [ownId, nextId],
    });

    async function requestChange() {
      await page.getByRole("button", { name: "Refresh", exact: true }).click();
      await page.getByRole("button", { name: "Sign in again" }).click();
      await signInToSchool(page, { studentId: nextId });
      return page.getByRole("alertdialog", { name: "Change account" });
    }

    const dialog = await requestChange();
    await expect(dialog).toHaveAccessibleDescription("Imported class tables will be deleted too.");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await choosePerson(page, "Alex");
    await choosePerson(page, ownId);

    await (await requestChange()).getByRole("button", { name: "Change", exact: true }).click();
    await expect(page.getByRole("button", { name: "Software Eng 王明 / Ada Lin IB-301", exact: true })).toBeVisible();
    await expect(people).toHaveCount(0);
    await expect(stat(desktopProfilePath(testInfo, "feature-cache", "personal", "timetable", "imported.json")))
      .rejects.toMatchObject({ code: "ENOENT" });
  });
});

test("system share link opens the import preview on a signed-in cold launch", async ({
  desktop, desktopOptions,
}, testInfo) => {
  await desktop.close();
  const link = "tigerduck://share/classtable/1KNTO5SJB234O09283J89PYINHMLGU86XQH3K2WVREW0CHIZS78?from=mail#code";
  await withDesktop(async app => {
    const page = await app.firstWindow();
    const preview = page.getByRole("dialog", { name: "Add class table" });
    await expect(preview.getByRole("textbox", { name: "Nickname" })).toHaveValue("B00015999");
    await expect(preview).toContainText("115-1");
  }, testInfo, { ...desktopOptions, launchArgs: [link] });
});

test("a second process opens the share preview in the existing main window", async ({ desktop, page }, testInfo) => {
  await page.getByRole("navigation").getByRole("button", { name: "Home", exact: true }).click();
  const executable = await desktop.evaluate(() => process.execPath);
  await promisify(execFile)(executable, [
    testInfo.outputPath("launcher"), `--user-data-dir=${desktopProfilePath(testInfo)}`,
    "tigerduck://share/classtable/17BPXMX1JS2NCFYLE9U09283GA1GT3S010",
  ], { timeout: 10000, env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined } });
  const preview = page.getByRole("dialog", { name: "Add class table" });
  await expect(preview.getByRole("textbox", { name: "Nickname" })).toHaveValue("B00015996");
  expect(desktop.windows()).toHaveLength(1);
});

test("system pen-pal links explain phone pairing on cold launch and second instance without importing", async ({
  desktop, desktopOptions, backendHandler,
}, testInfo) => {
  const code = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
  const traffic: string[] = [];
  const backend = backendHandler.respond;
  backendHandler.respond = (request, response) => {
    traffic.push(request.url ?? "");
    request.on("data", chunk => traffic.push(chunk.toString()));
    return backend(request, response);
  };
  await desktop.close();
  const link = `tigerduck://share/penpal/${code}`;
  await withDesktop(async app => {
    const page = await app.firstWindow();
    const pairing = page.getByRole("dialog", { name: "Pair pen pals on your phone instead" });
    await expect(pairing).toBeVisible();
    await expect(pairing.getByRole("textbox")).toHaveCount(0);
    await expect(pairing.getByRole("button", { name: "Import", exact: true })).toHaveCount(0);
    await pairing.getByRole("button", { name: "Confirm" }).click();
    await expect(pairing).toBeHidden();
    expect(await page.evaluate(() => window.tigerDuck.getImportedTimetables())).toEqual([]);

    const executable = await app.evaluate(() => process.execPath);
    async function secondInstance(suffix: string) {
      await promisify(execFile)(executable, [
        testInfo.outputPath("launcher"), `--user-data-dir=${desktopProfilePath(testInfo)}`,
        `tigerduck://share/${suffix}`,
      ], { timeout: 10000, env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined } });
    }
    await secondInstance(`penpal/${code.toLowerCase()}/`);
    await expect(pairing).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(pairing).toBeHidden();

    await secondInstance("penpal/SHORT");
    const damaged = page.getByRole("dialog", { name: "Couldn't import the class table" });
    await expect(damaged).toContainText("The share code is damaged or has been changed.");
    await page.keyboard.press("Escape");
    await expect(damaged).toBeHidden();

    await secondInstance("newer/SHORT");
    await expect(damaged).toContainText("This share code needs a newer version of the app.");
    await page.keyboard.press("Escape");
    await expect(damaged).toBeHidden();
    expect(await page.evaluate(() => window.tigerDuck.getImportedTimetables())).toEqual([]);

    await selectImage(page, "ONE_TERM");
    await expect(page.getByRole("dialog", { name: "Add class table" }).getByRole("textbox"))
      .toHaveValue("B00015999");
    expect(app.windows()).toHaveLength(1);
  }, testInfo, { ...desktopOptions, launchArgs: [link] });
  expect(traffic.join("")).not.toContain(code);
  expect(traffic.join("")).not.toContain("PENPAL");
});
