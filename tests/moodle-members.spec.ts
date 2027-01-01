import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { fakeMoodleCourse } from "./fixtures/moodle-course";
import { openSettings, signOutInSettings } from "./fixtures/settings";
import { readUnlessDeleted } from "./fixtures/saved-files";
import { fakeStudentId } from "./fixtures/school-login";
import { desktopProfilePath, withDesktop } from "./fixtures/electron";
import { glob, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import type { RequestListener } from "node:http";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures/network";
import { loginScreen, signInToSchool } from "./fixtures/sign-in";
import { fakeTimetable } from "./fixtures/timetable";

test.use({ systemLanguages: ["en-US"] });

test("sign-out before a cached members response discards the roster", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  const timetable = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
  const moodle = fakeAssignmentSchool();
  schoolHandler.respond = (request, response) => {
    if (request.url?.includes("core_enrol_get_enrolled_users"))
      return response.end(JSON.stringify([{ id: 53, fullname: "Jo", idnumber: "B00015201" }]));
    return request.url?.startsWith("/webservice/") ? moodle(request, response) : timetable(request, response);
  };
  backendHandler.respond = fakeTeachingTerm;
  await signInToSchool(page);
  await page.getByRole("navigation").getByRole("button", { name: "Class table" }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  await expect(page.getByRole("button", { name: "Members 1" })).toBeVisible();
  const readMembers = () => page.evaluate(() => window.tigerDuck.getCourseMembers("1142", "CS200001"));
  expect((await readMembers()).data).toMatchObject([{ name: "Jo" }]);
  schoolHandler.respond = request => request.destroy();
  await desktop.evaluate(({ ipcMain, BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents;
    const signOut = Reflect.get(ipcMain, "_invokeHandlers").get("account:sign-out");
    const Collator = Intl.Collator;
    // Let the offline read finish, then sign out while the IPC handler is preparing its reply.
    Intl.Collator = class extends Collator {
      constructor(...args: ConstructorParameters<typeof Collator>) {
        super(...args);
        Intl.Collator = Collator;
        Reflect.set(process, "membersTestSignOut", signOut({ sender: contents, senderFrame: contents.mainFrame }));
      }
    } as typeof Collator;
  });
  const reply = await readMembers();
  await desktop.evaluate(async () => {
    const leaving = Reflect.get(process, "membersTestSignOut");
    if (!leaving) throw new Error("The cached members reply did not reach the sign-out trigger");
    await leaving;
  });
  expect(await page.evaluate(() => window.tigerDuck.getSchoolStudentId())).toBeNull();
  expect(reply).toEqual({ error: "session-expired" });
});

test("member rows and photos stay consistent across legacy caches and case-variant refreshes", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  const timetable = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
  const moodle = fakeAssignmentSchool({ memberCourses: new Map([[55, []]]) });
  const picture = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jh1sAAAAASUVORK5CYII=", "base64");
  let photoRequests = 0;
  let memberName = "MiXeD Name";
  let memberStudentId = " b00015202 ";
  const online: typeof schoolHandler.respond = (request, response) => {
    if (request.url?.includes("/42/user/icon/")) {
      photoRequests++;
      return response.writeHead(200, { "content-type": "image/png" }).end(picture);
    }
    if (request.url?.includes("wsfunction=core_enrol_get_enrolled_users")) {
      return response.end(JSON.stringify([
        { id: 42, fullname: memberName, idnumber: memberStudentId,
          profileimageurl: "https://moodle2.ntust.edu.tw/pluginfile.php/42/user/icon/moove/f1" },
        { id: 53, fullname: "Alex", idnumber: "B00015201a" },
        { id: 54, fullname: "m00015203 @ Casey" },
        { id: 55, fullname: "No ID", email: "no-id@example.edu" },
      ]));
    }
    return request.url?.startsWith("/webservice/") ? moodle(request, response) : timetable(request, response);
  };
  schoolHandler.respond = online;
  backendHandler.respond = fakeTeachingTerm;
  const options = { ...desktopOptions, testKeystore: "available" } as const;
  const roster = (name: string) => [
    `${name} Me B00015202`, "Alex B00015201A", "Casey M00015203", "No ID",
  ];
  async function openRoster(page: Page) {
    await page.getByRole("navigation").getByRole("button", { name: "Class table" }).click();
    await page.getByRole("button", { name: /^Networks/ }).first().click();
    await page.getByRole("button", { name: "Members 4" }).click();
    return page.getByRole("dialog", { name: "Members" });
  }
  async function checkRosterAndProfile(page: Page, list: Locator, name = "MiXeD Name") {
    await expect(list.getByRole("listitem")).toHaveText(roster(name));
    for (const query of ["b00015202", "B00015202"]) {
      await list.getByRole("searchbox").fill(query);
      await expect(list.getByRole("listitem")).toHaveText([`${name} Me B00015202`]);
    }
    const member = list.getByRole("button", { name: `${name} Me B00015202`, exact: true });
    await member.click();
    const profile = page.getByRole("dialog", { name, exact: true });
    await expect(profile.getByRole("article").getByText("B00015202", { exact: true })).toBeVisible();
    await expect.poll(() => profile.getByRole("img", { name, exact: true })
      .evaluate(image => (image as HTMLImageElement).naturalWidth)).toBe(1);
    await page.keyboard.press("Escape");
    await expect(member).toBeFocused();
    await list.getByRole("button", { name: "Clear text" }).click();
    await expect(list.getByRole("searchbox")).toHaveValue("");
    await list.getByRole("button", { name: "No ID", exact: true }).click();
    const withoutId = page.getByRole("dialog", { name: "No ID" }).getByRole("article");
    await expect(withoutId.getByText("no-id@example.edu")).toBeVisible();
    await expect(withoutId.getByText("Student ID", { exact: true })).toHaveCount(0);
    await page.keyboard.press("Escape");
  }
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await signInToSchool(page);
    await checkRosterAndProfile(page, await openRoster(page));
  }, testInfo, options);
  expect(photoRequests).toBe(1);

  // Seed a legacy roster ordered by the raw IDs, with lowercase b after uppercase M.
  const root = desktopProfilePath(testInfo);
  const rosterFiles: string[] = [];
  for await (const file of glob("feature-cache/personal/moodle/*/members/*.json", { cwd: root })) rosterFiles.push(file);
  expect(rosterFiles).toHaveLength(1);
  const rosterPath = join(root, rosterFiles[0]);
  const snapshot = JSON.parse(await readFile(rosterPath, "utf8"));
  const [alex, self, casey, withoutId] = snapshot.data;
  snapshot.data = [{ ...alex, studentId: "B00015201a" }, casey, { ...self, studentId: "b00015202" }, withoutId];
  await writeFile(rosterPath, JSON.stringify(snapshot));
  const offline: typeof schoolHandler.respond = request => {
    if (request.url?.includes("/42/user/icon/")) photoRequests++;
    request.destroy();
  };
  schoolHandler.respond = backendHandler.respond = offline;
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    const list = await openRoster(page);
    await checkRosterAndProfile(page, list);
    schoolHandler.respond = online;
    backendHandler.respond = fakeTeachingTerm;
    for (const [id, name] of [["B00015202", "Updated Name"], ["b00015202", "Refreshed Name"]]) {
      memberStudentId = id;
      memberName = name;
      await page.keyboard.press("Control+r");
      await expect(list.getByRole("listitem")).toHaveText(roster(name));
    }
  }, testInfo, options);
  schoolHandler.respond = backendHandler.respond = offline;
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await checkRosterAndProfile(page, await openRoster(page), "Refreshed Name");
  }, testInfo, options);
  expect(photoRequests).toBe(1);
});

test("the student's own row comes first in its own section, also among search results, as Mac pins it", async ({
  page, schoolHandler, backendHandler,
}) => {
  const timetable = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
  const moodle = fakeAssignmentSchool();
  const member = (id: number, fullname: string, role: string) =>
    ({ id, fullname, roles: [{ shortname: role, name: role, sortorder: 0 }] });
  schoolHandler.respond = (request, response) => {
    if (!request.url?.startsWith("/webservice/")) return timetable(request, response);
    if (!request.url.includes("wsfunction=core_enrol_get_enrolled_users")) return moodle(request, response);
    response.end(JSON.stringify([
      member(10, "Pat", "editingteacher"), member(12, "B10000001@Adam", "student"),
      member(42, "B10000002@Sam", "student"), member(13, "B10000003@Zoe", "student"),
    ]));
  };
  backendHandler.respond = fakeTeachingTerm;
  await signInToSchool(page);
  await page.getByRole("navigation").getByRole("button", { name: "Class table" }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  await page.getByRole("button", { name: "Members 4" }).click();
  const list = page.getByRole("dialog", { name: "Members" });
  // The pinned row stays in its section: the instructor is still listed above it.
  await expect(list.getByRole("heading", { level: 3 })).toHaveText(["Instructor 1", "Students 3"]);
  await expect(list.getByRole("listitem")).toHaveText(["Pat", "Sam Me B10000002", "Adam B10000001", "Zoe B10000003"]);
  await list.getByRole("searchbox", { name: "Search" }).fill("a");
  await expect(list.getByRole("listitem")).toHaveText(["Pat", "Sam Me B10000002", "Adam B10000001"]);
});

for (const remaining of ["self", "empty"]) test(remaining + " roster hides Members after course members appear once by role and identify the signed-in Moodle user", async ({
  page, schoolHandler, backendHandler,
}) => {
  const timetable = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
  const moodle = fakeAssignmentSchool();
  let reduced = false;
  let instructor = "Pat";
  schoolHandler.respond = async (request, response) => {
    if (!request.url?.startsWith("/webservice/")) return timetable(request, response);
    if (!request.url.includes("wsfunction=core_enrol_get_enrolled_users")) return moodle(request, response);
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const fields = new URLSearchParams(Buffer.concat(chunks).toString());
    if (fields.get("courseid") !== "3" || fields.get("wstoken") !== "fixture-webservice-token") {
      return response.writeHead(400).end();
    }
    const member = (id: number, fullname: string, ...roles: string[]) =>
      ({ id, fullname, roles: roles.map(shortname => ({ shortname, name: shortname, sortorder: 0 })) });
    response.end(JSON.stringify(reduced ? (remaining === "self" ? [member(42, "Sam", "student")] : []) : [
      member(12, "Sam", "student"), member(42, "B123@Sam", "student"),
      member(53, "B00015401@Jo", "auditor_student"), member(24, "Kim", "student", "teacher"),
      member(10, instructor, "editingteacher"),
    ]));
  };
  backendHandler.respond = fakeTeachingTerm;
  await signInToSchool(page);
  await page.getByRole("navigation").getByRole("button", { name: "Class table" }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  const entry = page.getByRole("region", { name: "Moodle" }).getByRole("button", { name: "Members 5" });
  await entry.click({ timeout: 8000 });
  const list = page.getByRole("dialog", { name: "Members" });
  await expect(list.getByRole("heading", { level: 3 })).toHaveText([
    "Instructor 1", "Teaching assistants 1", "Auditors 1", "Students 2",
  ]);
  const roster = ["Pat", "Kim", "Jo B00015401", "Sam Me B123", "Sam"];
  await expect(list.getByRole("listitem")).toHaveText(roster);
  const search = list.getByRole("searchbox", { name: "Search" });
  await expect(search).toBeVisible();
  await search.fill(" sAm ");
  await expect(list.getByRole("listitem")).toHaveText(["Sam Me B123", "Sam"]);
  await expect(list.getByRole("heading", { level: 3 })).toHaveText(["Students 2"]);
  await search.fill("b12");
  await expect(list.getByRole("listitem")).toHaveText(["Sam Me B123"]);
  await search.fill("computer science");
  await expect(list.getByRole("listitem")).toHaveText(["Jo B00015401"]);
  await search.fill("missing member");
  await expect(list.getByRole("listitem")).toHaveCount(0);
  await list.getByRole("button", { name: "Clear text" }).click();
  await expect(search).toHaveValue("");
  await expect(list.getByRole("heading", { level: 3 })).toHaveText([
    "Instructor 1", "Teaching assistants 1", "Auditors 1", "Students 2",
  ]);
  await expect(list.getByRole("listitem")).toHaveText(roster);
  // Ctrl+R is ignored while a refresh is still under way, as the disabled Refresh button shows.
  const refresh = page.locator('.sync-toolbar button[aria-label="Refresh"]');
  const pressRefresh = async () => {
    await expect(refresh).toBeEnabled();
    await page.keyboard.press("Control+r");
  };
  instructor = "Robin";
  await pressRefresh();
  await expect(list.getByRole("listitem").first()).toHaveText("Robin");
  const online = schoolHandler.respond;
  schoolHandler.respond = request => request.socket.destroy();
  await pressRefresh();
  await expect(list.locator(".moodle-refresh-note button")).toHaveText("Unable to connect. Please check your network connection.");
  await expect(list.getByRole("listitem").first()).toHaveText("Robin");
  schoolHandler.respond = online;
  // A name only the recovery's own read gives, which shows that it has answered.
  instructor = "Alex";
  await pressRefresh();
  await expect(list.getByRole("listitem").first()).toHaveText("Alex");
  await expect(list.getByRole("alert")).toHaveCount(0);
  await list.getByRole("button", { name: "Back" }).click();
  await expect(entry).toBeFocused();
  await entry.click();
  reduced = true;
  await pressRefresh();
  await expect(list.getByText("Alex")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: /^Members/ })).toHaveCount(0);
});

for (const cleanup of ["sign-out", "account change", "clear"]) {
  test(`a classmate profile shows their photo and shared courses, and ${cleanup} clears the photo`, async ({
    desktopOptions, schoolHandler, backendHandler,
  }, testInfo) => {
    const pixel = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jh1sAAAAASUVORK5CYII=";
    const picture = Buffer.concat([Buffer.from(pixel, "base64"), Buffer.alloc(750_000)]).toString("base64");
    const timetable = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
    const moodle = fakeAssignmentSchool({ memberCourses: new Map([[53, [
      { id: 1, fullname: "Algorithms" }, { id: 3, fullname: "Networks" }, { id: 200, fullname: "Unrelated seminar" },
    ]]]) });
    schoolHandler.respond = async (request, response) => {
      if (request.url?.startsWith("/webservice/pluginfile.php/53/user/icon/")) {
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        if (new URLSearchParams(Buffer.concat(chunks).toString()).get("token") !== "fixture-webservice-token")
          return response.writeHead(403).end();
        return response.writeHead(200, { "content-type": "image/png" }).end(Buffer.from(picture, "base64"));
      }
      if (request.url?.includes("wsfunction=core_enrol_get_enrolled_users")) {
        return response.end(JSON.stringify([{ id: 53, fullname: "Jo", idnumber: "B00015201", email: "jo@example.edu",
          groups: [{ name: "Tuesday lab" }], profileimageurl: "https://moodle2.ntust.edu.tw/pluginfile.php/53/user/icon/moove/f1" }]));
      }
      return request.url?.startsWith("/webservice/") ? moodle(request, response) : timetable(request, response);
    };
    backendHandler.respond = fakeTeachingTerm;
    await withDesktop(async desktop => {
      const page = await desktop.firstWindow();
      await signInToSchool(page);
      await page.getByRole("navigation").getByRole("button", { name: "Class table" }).click();
      await page.getByRole("button", { name: /^Networks/ }).first().click();
      const panel = page.getByRole("dialog");
      await panel.getByRole("button", { name: "Members 1" }).click();
      await panel.getByRole("searchbox").fill("B00015");
      await panel.getByRole("button", { name: /Jo/ }).click();
      await expect(panel).toContainText("jo@example.edu");
      await expect(panel).toContainText("B00015201");
      await expect(panel).toContainText("Tuesday lab");
      await expect(panel).toContainText("Department of Computer Science and Information Engineering");
      await expect(panel).toContainText("Algorithms");
      await expect(panel).not.toContainText(/Networks|Unrelated seminar/);
      await expect.poll(() => panel.getByRole("img", { name: "Jo" }).evaluate(image => (image as HTMLImageElement).naturalWidth)).toBe(1);
      let openedPicture: string | undefined;
      if (cleanup === "sign-out") {
        await desktop.evaluate(({ shell }) => {
          shell.openPath = async path => { Reflect.set(shell, "openedPicture", path); return ""; };
        });
        await panel.getByRole("button", { name: "Jo", exact: true }).click({ timeout: 3000 });
        const viewerPath = () => desktop.evaluate(({ shell }) => Reflect.get(shell, "openedPicture") as string | undefined);
        await expect.poll(viewerPath).toMatch(/\.png$/i);
        openedPicture = await viewerPath();
        expect((await readFile(openedPicture!)).toString("base64")).toBe(picture);
      }
      await page.keyboard.press("Escape");
      await expect(panel.getByRole("button", { name: /Jo/ })).toBeFocused();
      await expect(panel.getByRole("searchbox")).toHaveValue("B00015");
      const directory = desktopProfilePath(testInfo, "feature-cache", "personal", "moodle");
      async function hasPicture() {
        const files = await readdir(directory, { recursive: true, withFileTypes: true }).catch(() => []);
        for (const file of files.filter(entry => entry.isFile())) {
          if ((await readUnlessDeleted(join(file.parentPath, file.name)))?.includes(picture)) return true;
        }
        return false;
      }
      expect(await hasPicture()).toBe(true);
      if (cleanup === "clear") {
        schoolHandler.respond = backendHandler.respond = request => request.destroy();
        const settings = await openSettings(desktop, page, "other");
        const cache = settings.getByRole("region", { name: "Moodle materials" });
        await expect(cache.getByRole("status")).toHaveText(/^1(?:\.0)? MB$/);
        await cache.getByRole("button", { name: "Clear cache" }).click();
        await expect(cache.getByRole("status")).toHaveText(/^0 (?:B|bytes?)$/);
      } else if (cleanup === "sign-out") {
        await signOutInSettings(desktop, page);
        await expect(await loginScreen(page)).toBeVisible();
      } else {
        schoolHandler.respond = fakeTimetable("Networks", { selectionCookie: "selection=renewed", studentIds: [fakeStudentId, "OTHER-STUDENT"] });
        await page.keyboard.press("Escape");
        await page.keyboard.press("Escape");
        await page.getByRole("button", { name: "Refresh", exact: true }).click();
        await page.getByRole("button", { name: "Sign in again", exact: true }).click();
        const login = await signInToSchool(page, { studentId: "OTHER-STUDENT" });
        await expect(login).toHaveCount(0);
      }
      await expect.poll(hasPicture).toBe(false);
      if (openedPicture) await expect(readFile(openedPicture)).rejects.toMatchObject({ code: "ENOENT" });
    }, testInfo, { ...desktopOptions, testKeystore: cleanup === "clear" ? "available" : "unavailable" });
    if (cleanup === "clear") await withDesktop(async desktop => {
      const page = await desktop.firstWindow();
      await expect(page.getByRole("navigation")).toBeVisible();
      const settings = await openSettings(desktop, page, "other");
      await expect(settings.getByRole("region", { name: "Moodle materials" }).getByRole("status")).toHaveText(/^0 (?:B|bytes?)$/);
    }, testInfo, { ...desktopOptions, testKeystore: "available" });
  });
}

for (const scenario of ["photo refresh", "sign-out during picture export"]) {
  test(scenario, async ({ desktop, page, schoolHandler, backendHandler }) => {
    const moodle = fakeAssignmentSchool();
    const roster = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
    let status = 200;
    let photoUrl: string | undefined = "https://moodle2.ntust.edu.tw/pluginfile.php/42/user/icon/moove/f1";
    schoolHandler.respond = (req, res) => {
      if (req.url?.includes("/user/icon/")) return res.writeHead(status, { "content-type": "image/png" }).end("picture");
      if (req.url?.includes("core_enrol_get_enrolled_users"))
        return res.end(JSON.stringify([{ id: 42, profileimageurl: photoUrl, email: status + "@example.edu" }]));
      return req.url?.startsWith("/webservice/") ? moodle(req, res) : roster(req, res);
    };
    backendHandler.respond = fakeTeachingTerm;
    await signInToSchool(page);
    await page.getByRole("navigation").getByRole("button", { name: "Class table" }).click();
    await page.getByRole("button", { name: /^Networks/ }).first().click();
    await expect(page.getByRole("button", { name: /Assignments.*[0-9]/ })).toBeVisible();
    const profile = () => page.evaluate(() => window.tigerDuck.getMemberProfile("1142", "CS200001", 42));
    const picture = "data:image/png;base64,cGljdHVyZQ==";
    expect((await profile()).data?.picture).toBe(picture);
    if (scenario === "photo refresh") {
      status = 503;
      expect((await profile()).data).toMatchObject({ picture, email: "503@example.edu" });
      photoUrl = undefined;
      expect((await profile()).data?.picture).toBeUndefined();
      photoUrl = "https://moodle2.ntust.edu.tw/pluginfile.php/42/user/icon/moove/f1";
      expect((await profile()).data).toMatchObject({ email: "503@example.edu" });
      expect((await profile()).data?.picture).toBeUndefined();
      status = 200;
      expect((await profile()).data?.picture).toBe(picture);
      status = 404;
      expect((await profile()).data?.picture).toBeUndefined();
      return;
    }
    await desktop.evaluate(() => {
      const fs = process.getBuiltinModule("node:fs/promises") as typeof import("node:fs/promises");
      const mkdir = fs.mkdir;
      fs.mkdir = (async (...args: Parameters<typeof mkdir>) => {
        const result = await mkdir(...args);
        if (String(args[0]).includes("member-pictures"))
          await new Promise<void>(resolve => Reflect.set(process, "resumePictureExport", resolve));
        return result;
      }) as typeof mkdir;
      const write = fs.writeFile;
      fs.writeFile = (...args) => {
        if (String(args[0]).includes("member-pictures")) Reflect.set(process, "wrotePicture", true);
        return write(...args);
      };
    });
    const opening = page.evaluate(() => window.tigerDuck.openMemberPicture("1142", "CS200001", 42));
    await expect.poll(() => desktop.evaluate(() => Reflect.has(process, "resumePictureExport"))).toBe(true);
    const leaving = page.evaluate(() => window.tigerDuck.signOut());
    try {
      await expect.poll(() => page.evaluate(() => window.tigerDuck.getSchoolStudentId())).toBeNull();
    } finally {
      await desktop.evaluate(() => Reflect.get(process, "resumePictureExport")());
      await Promise.all([opening, leaving]);
    }
    expect(await desktop.evaluate(() => Reflect.has(process, "wrotePicture"))).toBe(false);
  });
}

/** A school whose member list answers, with only the fields asked for, while each profile read fails. */
function schoolWithoutProfiles() {
  const timetable = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
  const moodle = fakeAssignmentSchool();
  const person: Record<string, unknown> = {
    id: 53, fullname: "Jo", idnumber: "B00015201", email: " jo@example.edu ",
    groups: [{ name: "Tuesday lab" }, { name: " " }, { name: "Reading &amp; writing" }],
  };
  const respond: RequestListener = async (request, response) => {
    if (!request.url?.includes("core_enrol_get_enrolled_users"))
      return request.url?.startsWith("/webservice/") ? moodle(request, response) : timetable(request, response);
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const asked = new URLSearchParams(Buffer.concat(chunks).toString()).get("options[0][value]")!.split(",");
    if (asked.includes("profileimageurl")) return response.writeHead(500).end();
    response.end(JSON.stringify([Object.fromEntries(Object.entries(person).filter(([field]) => asked.includes(field)))]));
  };
  return respond;
}

async function openJo(page: Page) {
  await page.getByRole("navigation").getByRole("button", { name: "Class table" }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  await page.getByRole("button", { name: "Members 1" }).click();
  await page.getByRole("button", { name: /^Jo/ }).click();
  return page.getByRole("dialog", { name: "Jo" });
}

test("a profile whose own read fails still shows the email and groups of the member list", async ({
  page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = schoolWithoutProfiles();
  backendHandler.respond = fakeTeachingTerm;
  await signInToSchool(page);
  const profile = await openJo(page);
  await expect(profile.getByRole("definition")).toHaveText([
    "B00015201", "Department of Computer Science and Information Engineering", "jo@example.edu",
    "Tuesday lab、Reading & writing",
  ]);
});

test("member lists saved without email and groups still open, with what the saved profile holds", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  const online = schoolWithoutProfiles();
  schoolHandler.respond = online;
  backendHandler.respond = fakeTeachingTerm;
  const options = { ...desktopOptions, testKeystore: "available" } as const;
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await signInToSchool(page);
    await openJo(page);
  }, testInfo, options);

  // As the release before this one saved them: the list without email or groups, and a profile.
  const moodle = desktopProfilePath(testInfo, "feature-cache", "personal", "moodle");
  let account = "";
  for await (const saved of glob("*/members/1142cs200001.json", { cwd: moodle })) account = join(moodle, saved, "..", "..");
  const lastUpdatedAt = new Date().toISOString();
  await writeFile(join(account, "members", "1142cs200001.json"), JSON.stringify({ lastUpdatedAt, data: [
    { id: 53, role: { shortName: "student", name: "", sortOrder: 0 }, isMe: false, name: "Jo", studentId: "B00015201" },
  ] }));
  await mkdir(join(account, "profiles"), { recursive: true });
  await writeFile(join(account, "profiles", "1142cs200001-53.json"), JSON.stringify({ lastUpdatedAt, data: {
    groups: ["Saved lab", "Saved seminar"], courses: ["Algorithms"], email: "saved@example.edu",
  } }));

  schoolHandler.respond = request => request.destroy();
  await withDesktop(async desktop => {
    const profile = await openJo(await desktop.firstWindow());
    await expect(profile.getByRole("definition")).toHaveText([
      "B00015201", "Department of Computer Science and Information Engineering", "saved@example.edu",
      "Saved lab、Saved seminar",
    ]);
    await expect(profile.getByRole("listitem")).toHaveText(["Algorithms"]);
  }, testInfo, options);
});

test("a profile shows custom fields, description and interests as text, and writes to the email, as Mac does", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  const timetable = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
  const moodle = fakeAssignmentSchool({ memberCourses: new Map([[53, []]]) });
  const person: Record<string, unknown> = {
    id: 53, fullname: "Jo", idnumber: "B00015201", email: "jo?subject=hi@example.edu",
    description: '<p>Likes <b>routers</b> &amp; switches.</p><script>window.injected = 1</script><p>Ask me<img src=x onerror="window.injected = 1"></p>',
    interests: " networking, , board games ",
    customfields: [
      { type: "text", name: "Nick<i>name</i>", value: "<span>Jojo</span>", shortname: "nick" },
      { type: "textarea", name: "Empty", value: "<p> </p>" },
      { type: "text", name: "Unset" },
      { type: "checkbox", name: "Consent", value: "1" },
      { type: "datetime", name: "Birthday", value: "946684800" },
      { type: "menu", name: "Lab", value: "Tuesday" },
    ],
  };
  schoolHandler.respond = async (request, response) => {
    if (!request.url?.includes("core_enrol_get_enrolled_users"))
      return request.url?.startsWith("/webservice/") ? moodle(request, response) : timetable(request, response);
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const asked = new URLSearchParams(Buffer.concat(chunks).toString()).get("options[0][value]")!.split(",");
    response.end(JSON.stringify([Object.fromEntries(Object.entries(person).filter(([field]) => asked.includes(field)))]));
  };
  backendHandler.respond = fakeTeachingTerm;
  await desktop.evaluate(({ shell }) => {
    shell.openExternal = async url => { Reflect.set(shell, "testOpenedUrl", url); };
  });
  await signInToSchool(page);
  const profile = await openJo(page);
  await expect(profile.getByRole("term")).toHaveText(["Student ID", "Department", "Email", "Nickname", "Lab"]);
  await expect(profile.getByRole("definition").nth(3)).toHaveText("Jojo");
  await expect(profile.getByRole("definition").nth(4)).toHaveText("Tuesday");
  await expect(profile.getByText("Likes routers & switches. Ask me", { exact: true })).toBeVisible();
  await expect(profile.getByText("#networking", { exact: true })).toBeVisible();
  await expect(profile.getByText("#board games", { exact: true })).toBeVisible();
  await expect(profile.getByText(/^#/)).toHaveCount(2);
  expect(await page.evaluate(() => Reflect.get(window, "injected"))).toBeUndefined();
  await profile.getByRole("link", { name: "jo?subject=hi@example.edu" }).click({ timeout: 5000 });
  await expect.poll(() => desktop.evaluate(({ shell }) => Reflect.get(shell, "testOpenedUrl")))
    .toBe("mailto:jo%3Fsubject%3Dhi@example.edu");
});

// Like Mac's `api.picture` (MoodleFileRequests.swift:27-45), an error reply to a picture is handled like
// any other read's: one more try after an access error, and a new token after an expired one.
for (const { reply, renewals, shown } of [
  { reply: "an access error once", renewals: 0, shown: true },
  { reply: "an expired token", renewals: 1, shown: true },
  { reply: "an expired token for that picture alone", renewals: 0, shown: false },
] as const) {
  test(`a member picture answered with ${reply} is ${shown ? "read again" : "left out without signing in"}`, async ({
    desktopOptions, schoolHandler, backendHandler,
  }, testInfo) => {
    const pixel = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jh1sAAAAASUVORK5CYII=";
    const course = fakeMoodleCourse();
    let asked = 0;
    let signIns = 0;
    schoolHandler.respond = async (request, response) => {
      if (request.method === "POST" && request.url === "/account/login?service=moodle") signIns++;
      if (request.url?.startsWith("/webservice/pluginfile.php/")) {
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        const token = new URLSearchParams(Buffer.concat(chunks).toString()).get("token");
        asked++;
        const refuse = (errorcode: string) => response.writeHead(200, { "content-type": "application/json" })
          .end(JSON.stringify({ errorcode, error: "Moodle said no" }));
        if (reply === "an access error once" && asked === 1) return refuse("accessexception");
        if (reply === "an expired token for that picture alone") return refuse("invalidtoken");
        // The token runs out just as the picture is asked for.
        if (reply === "an expired token" && asked === 1) course.state.token = "fixture-replacement-token";
        if (token !== course.state.token) return refuse("invalidtoken");
        return response.writeHead(200, { "content-type": "image/png" }).end(Buffer.from(pixel, "base64"));
      }
      if (request.url?.includes("wsfunction=core_enrol_get_enrolled_users")) {
        return response.end(JSON.stringify([{ id: 43, fullname: "Jo", idnumber: "B00015201", groups: [{ name: "Tuesday lab" }],
          profileimageurl: "https://moodle2.ntust.edu.tw/pluginfile.php/43/user/icon/moove/f1" }]));
      }
      return course.respond(request, response);
    };
    backendHandler.respond = fakeTeachingTerm;
    await withDesktop(async desktop => {
      const page = await desktop.firstWindow();
      await signInToSchool(page);
      await page.getByRole("navigation").getByRole("button", { name: "Class table" }).click();
      await page.getByRole("button", { name: /^Networks/ }).first().click();
      const panel = page.getByRole("dialog");
      await panel.getByRole("button", { name: "Members 1" }).click();
      const before = signIns;
      await panel.getByRole("button", { name: /Jo/ }).click();
      await expect(panel).toContainText("Tuesday lab");
      // Shown once the profile's own read, the picture with it, has ended.
      await expect(panel).toContainText("Shared course 1");
      if (shown) await expect(panel.getByRole("img", { name: "Jo" })).toBeVisible();
      else await expect(panel.getByRole("img", { name: "Jo" })).toHaveCount(0);
      expect(signIns - before).toBe(renewals);
    }, testInfo, { ...desktopOptions, testKeystore: "available" });
  });
}
