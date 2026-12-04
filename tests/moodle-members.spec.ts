import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { openSettings, signOutInSettings } from "./fixtures/settings";
import { fakeStudentId } from "./fixtures/school-login";
import { desktopProfilePath, withDesktop } from "./fixtures/electron";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "./fixtures/network";
import { loginScreen, signInToSchool } from "./fixtures/sign-in";
import { fakeTimetable } from "./fixtures/timetable";

test.use({ systemLanguages: ["en-US"] });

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
      member(53, "B11415001@Jo", "auditor_student"), member(24, "Kim", "student", "teacher"),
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
  const roster = ["Pat", "Kim", "Jo B11415001", "Sam Me B123", "Sam"];
  await expect(list.getByRole("listitem")).toHaveText(roster);
  const search = list.getByRole("searchbox", { name: "Search" });
  await expect(search).toBeVisible();
  await search.fill(" sAm ");
  await expect(list.getByRole("listitem")).toHaveText(["Sam Me B123", "Sam"]);
  await expect(list.getByRole("heading", { level: 3 })).toHaveText(["Students 2"]);
  await search.fill("b12");
  await expect(list.getByRole("listitem")).toHaveText(["Sam Me B123"]);
  await search.fill("computer science");
  await expect(list.getByRole("listitem")).toHaveText(["Jo B11415001"]);
  await search.fill("missing member");
  await expect(list.getByRole("listitem")).toHaveCount(0);
  await list.getByRole("button", { name: "Clear text" }).click();
  await expect(search).toHaveValue("");
  await expect(list.getByRole("heading", { level: 3 })).toHaveText([
    "Instructor 1", "Teaching assistants 1", "Auditors 1", "Students 2",
  ]);
  await expect(list.getByRole("listitem")).toHaveText(roster);
  instructor = "Robin";
  await page.keyboard.press("Control+r");
  await expect(list.getByRole("listitem").first()).toHaveText("Robin");
  const online = schoolHandler.respond;
  schoolHandler.respond = request => request.socket.destroy();
  await page.keyboard.press("Control+r");
  await expect(list.getByRole("alert")).toHaveText("Unable to connect. Please check your network connection.");
  await expect(list.getByRole("listitem").first()).toHaveText("Robin");
  schoolHandler.respond = online;
  await page.keyboard.press("Control+r");
  await expect(list.getByRole("alert")).toHaveCount(0);
  await list.getByRole("button", { name: "Back" }).click();
  await expect(entry).toBeFocused();
  await entry.click();
  reduced = true;
  await page.keyboard.press("Control+r");
  await expect(list.getByText("Robin")).toHaveCount(0);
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
        return response.end(JSON.stringify([{ id: 53, fullname: "Jo", idnumber: "B11215001", email: "jo@example.edu",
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
      await panel.getByRole("searchbox").fill("B11215");
      await panel.getByRole("button", { name: /Jo/ }).click();
      await expect(panel).toContainText("jo@example.edu");
      await expect(panel).toContainText("B11215001");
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
      await expect(panel.getByRole("searchbox")).toHaveValue("B11215");
      const directory = desktopProfilePath(testInfo, "feature-cache", "personal", "moodle");
      async function hasPicture() {
        const files = await readdir(directory, { recursive: true, withFileTypes: true }).catch(() => []);
        for (const file of files.filter(entry => entry.isFile())) {
          if ((await readFile(join(file.parentPath, file.name))).includes(picture)) return true;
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
