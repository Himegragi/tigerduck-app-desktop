import type { ElectronApplication, Locator, Page, TestInfo } from "@playwright/test";
import { glob, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import type { IncomingMessage, RequestListener, ServerResponse } from "node:http";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { desktopProfilePath, withDesktop } from "./fixtures/electron";
import { mainClockWaits } from "./fixtures/main-clock";
import { fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { fakeMoodleCourse } from "./fixtures/moodle-course";
import { expect, test } from "./fixtures/network";
import { fakePassword, fakeStudentId } from "./fixtures/school-login";
import { openSettings, signOutInSettings } from "./fixtures/settings";
import { loginScreen, signInToSchool } from "./fixtures/sign-in";

test.use({ systemLanguages: ["en-US"] });

const fileurl = "https://moodle2.ntust.edu.tw/webservice/pluginfile.php/3/notes.pdf";

test("a failed download says what went wrong, as Mac does", async ({
  desktop, page, schoolHandler, backendHandler,
}, testInfo) => {
  const course = fakeMoodleCourse();
  const json = (response: ServerResponse, status: number, body: unknown) =>
    response.writeHead(status, { "content-type": "application/json; charset=utf-8" }).end(JSON.stringify(body));
  const moodleError = (errorcode: string) => ({ errorcode, error: "Moodle said no", stacktrace: null, debuginfo: null });
  let file = (response: ServerResponse) => { response.destroy(); };
  schoolHandler.respond = (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname.startsWith("/webservice/pluginfile.php/")) return file(response);
    if (url.searchParams.get("wsfunction") === "core_course_get_contents") {
      return response.end(JSON.stringify([{ id: 1, name: "Week one", modules: [
        { id: 2, instance: 2, name: "Handout", modname: "resource", contents: [{ type: "file", filename: "notes.pdf", fileurl }] },
      ] }]));
    }
    return course.respond(request, response);
  };
  backendHandler.respond = fakeTeachingTerm;
  await desktop.evaluate(({ shell }) => { shell.openPath = async () => ""; });
  await signInToSchool(page);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  await page.getByRole("button", { name: "Materials 1" }).click();
  const panel = page.getByRole("dialog", { name: "Materials" });
  const handout = panel.getByRole("button", { name: "Handout", exact: true });

  const cases: [string, typeof file, string][] = [
    ["connection lost", response => { response.destroy(); },
      "Unable to connect. Please check your network connection."],
    ["connection lost mid-file", response => {
      response.writeHead(200, { "content-type": "application/pdf", "content-length": 100 });
      response.write("par", () => response.destroy());
    }, "Unable to connect. Please check your network connection."],
    ["server error", response => { response.writeHead(500).end("<h1>Internal error</h1>"); },
      "Moodle returned an unexpected HTTP status: 500"],
    ["redirect", response => { response.writeHead(303, { location: "https://moodle2.ntust.edu.tw/" }).end(); },
      "Moodle returned an unexpected HTTP status: 303"],
    ["maintenance", response => { json(response, 200, moodleError("sitemaintenance")); },
      "Moodle is under maintenance. Try again later."],
    ["web service off", response => { json(response, 403, { errorcode: "accessexception" }); },
      "The Moodle webservice is currently unavailable."],
    ["other Moodle error", response => { json(response, 404, moodleError("filenotfound")); },
      "Moodle returned a malformed response: filenotfound"],
  ];
  let asked = 0;
  for (const [name, respond, message] of cases) {
    file = response => { asked += 1; respond(response); };
    const before = asked;
    await handout.click();
    // Two cases are worded alike, so the message alone does not tell that this download has ended. A click
    // while it is still under way would cancel it.
    await expect.poll(async () => asked > before && (await page.evaluate(() => window.tigerDuck.getCourseDownloads()))
      .some(download => download.failure !== undefined), name).toBe(true);
    await expect(panel.getByRole("alert"), name).toHaveText(message);
  }

  // The disk refuses the file. Mac shows the system's description, which desktop has none of in the
  // student's language: Node's names an error code and a path.
  file = response => { response.end("course bytes"); };
  const downloads = desktopProfilePath(testInfo, "feature-cache", "personal", "moodle-downloads");
  await mkdir(dirname(downloads), { recursive: true });
  await rm(downloads, { recursive: true, force: true });
  await writeFile(downloads, "not a folder");
  await handout.click();
  await expect(panel.getByRole("alert")).toHaveText("Download failed");

  // The system cannot open the file it downloaded, and says why in words of its own.
  await rm(downloads);
  await desktop.evaluate(({ shell }) => { shell.openPath = async path => "Failed to open " + path; });
  await handout.click();
  await expect(panel.getByRole("alert")).toHaveText("This file can't be shown here.");

  const lateOpen = await recordOpenedFiles(desktop);
  await handout.click();
  // The click alone clears the message, so wait for the file to reach the system before going on.
  await expect.poll(async () => (await lateOpen()).length).toBe(1);
  await expect(panel.getByRole("alert")).toHaveCount(0);

  // The download finishes, and the disk then refuses to give the file back.
  await rm(downloads, { recursive: true, force: true });
  const openedPaths = await recordOpenedFiles(desktop);
  const readingBackFails = (details: { code: string; syscall?: string }) => desktop.evaluate((_, details) => {
    const fs = process.getBuiltinModule("node:fs/promises") as typeof import("node:fs/promises");
    const open = fs.open;
    fs.open = async (path, flags, mode) => {
      if (flags !== "r" || !String(path).endsWith("notes.pdf")) return open(path, flags, mode);
      fs.open = open;
      throw Object.assign(new Error(details.code + ": refused, open '" + String(path) + "'"), details);
    };
  }, details);
  await readingBackFails({ code: "EPERM", syscall: "open" });
  await handout.click();
  await expect(panel.getByRole("alert")).toHaveText("Download failed");
  expect(await savedDownloads(testInfo)).toEqual(["notes.pdf"]);
  expect(await openedPaths()).toEqual([]);

  // Any other error is not a disk that failed.
  await readingBackFails({ code: "ERR_INVALID_STATE" });
  await handout.click();
  await expect(panel.getByRole("alert")).toHaveText("Invalid server response");

  await handout.click();
  await expect.poll(async () => (await openedPaths()).length).toBe(1);
  await expect(panel.getByRole("alert")).toHaveCount(0);
});

test("a download that fails again at once says why, not nothing", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  const course = fakeMoodleCourse();
  let status = 500;
  schoolHandler.respond = (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname.startsWith("/webservice/pluginfile.php/")) {
      request.resume();
      return response.writeHead(status, { "content-type": "application/pdf" }).end("course bytes");
    }
    if (url.searchParams.get("wsfunction") === "core_course_get_contents") {
      return response.end(JSON.stringify([{ id: 1, name: "Week one", modules: [
        { id: 2, instance: 2, name: "Handout", modname: "resource", contents: [{ type: "file", filename: "notes.pdf", fileurl }] },
      ] }]));
    }
    return course.respond(request, response);
  };
  backendHandler.respond = fakeTeachingTerm;
  await desktop.evaluate(({ shell }) => { shell.openPath = async () => "refused"; });
  await signInToSchool(page);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  await page.getByRole("button", { name: "Materials 1" }).click();
  const panel = page.getByRole("dialog", { name: "Materials" });
  const handout = panel.getByRole("button", { name: "Handout", exact: true });
  await handout.click();
  await expect(panel.getByRole("alert")).toHaveText("Moodle returned an unexpected HTTP status: 500");
  // The file now arrives at once and the system cannot open it, so both answers reach the page together.
  status = 200;
  await handout.click();
  await expect(panel.getByRole("alert")).toHaveText("This file can't be shown here.");
});

test("a Moodle page that cannot be saved says nothing of the computer's files", async ({
  page, schoolHandler, backendHandler,
}, testInfo) => {
  schoolHandler.respond = fakeMoodleCourse().respond;
  backendHandler.respond = fakeTeachingTerm;
  await signInToSchool(page);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  await page.getByRole("button", { name: /^Forums/ }).click();
  await page.getByRole("button", { name: /Lab forum/ }).click();
  const thread = page.getByRole("dialog", { name: "Lab forum" }).getByRole("button", { name: /Discussion 1/ });
  await expect(thread).toBeVisible();

  // A file where the folder of the saved pages belongs, so that the thread's replies cannot be saved.
  const moodle = desktopProfilePath(testInfo, "feature-cache", "personal", "moodle");
  await rm(moodle, { recursive: true, force: true });
  await writeFile(moodle, "not a folder");
  await thread.click();
  await expect(page.getByRole("dialog", { name: "Discussion 1" }).getByRole("alert"))
    .toHaveText("Invalid server response");
});

// Mac asks for a new token with the saved password (MoodleTokenService.swift:154-155), and says when there is
// none. Whether this computer can save one differs between systems, so each case states it.
for (const { testKeystore, state, message } of [
  { testKeystore: "available", state: "a saved password", message: "Moodle token is no longer valid; reauthorization required." },
  { testKeystore: "unavailable", state: "no saved password",
    message: "No saved NTUST credentials found; cannot refresh the Moodle token." },
] as const) {
  test(`a download whose token Moodle keeps refusing says so with ${state}`, async ({
    desktopOptions, schoolHandler, backendHandler,
  }, testInfo) => {
    const course = fakeMoodleCourse();
    let fileRequests = 0;
    schoolHandler.respond = (request, response) => {
      const url = new URL(request.url ?? "/", "http://localhost");
      if (url.pathname.startsWith("/webservice/pluginfile.php/")) {
        fileRequests += 1;
        return response.writeHead(200, { "content-type": "application/json" })
          .end(JSON.stringify({ errorcode: "invalidtoken", error: "Invalid token", stacktrace: null, debuginfo: null }));
      }
      if (url.searchParams.get("wsfunction") === "core_course_get_contents") {
        return response.end(materialsWith([moodleFile("notes.pdf", "application/pdf")]));
      }
      return course.respond(request, response);
    };
    backendHandler.respond = fakeTeachingTerm;
    await withDesktop(async desktop => {
      const page = await desktop.firstWindow();
      await expect(await signInToSchool(page)).toHaveCount(0);
      const panel = await openMaterials(page);
      await panel.getByRole("button", { name: "notes.pdf", exact: true }).click();
      await expect(panel.getByRole("alert")).toHaveText(message);
      expect(fileRequests).toBe(testKeystore === "available" ? 2 : 1);
    }, testInfo, { ...desktopOptions, testKeystore });
  });
}

// Like Mac's token harvest (MoodleTokenHarvest.swift:216-224), only a refusal that calls the password wrong
// says the school rejected it, and so does the wait that follows one (MoodleWebserviceError.swift:47-48).
for (const { refusal, first, waiting } of [
  { refusal: "帳號或密碼輸入錯誤",
    first: "NTUST SSO rejected the Moodle authorization: 帳號或密碼輸入錯誤",
    waiting: "NTUST SSO rejected the Moodle authorization. Please verify your credentials." },
  { refusal: "Something went wrong", first: "Auto sign-in failed", waiting: "Auto sign-in failed" },
]) {
  test(`an expired token's sign-in refused with "${refusal}" is worded as Mac words it`, async ({
    desktopOptions, schoolHandler, backendHandler,
  }, testInfo) => {
    const course = fakeMoodleCourse();
    let refuse = false;
    schoolHandler.respond = (request, response) => {
      const url = new URL(request.url ?? "/", "http://localhost");
      if (url.pathname.startsWith("/webservice/pluginfile.php/")) {
        refuse = true;
        return response.writeHead(200, { "content-type": "application/json" })
          .end(JSON.stringify({ errorcode: "invalidtoken", error: "Invalid token", stacktrace: null, debuginfo: null }));
      }
      if (url.searchParams.get("wsfunction") === "core_course_get_contents") {
        return response.end(JSON.stringify([{ id: 1, name: "Week one", modules: [
          { id: 2, instance: 2, name: "Handout", modname: "resource", contents: [{ type: "file", filename: "notes.pdf", fileurl }] },
        ] }]));
      }
      if (refuse && request.method === "POST" && url.pathname === "/account/login" && url.searchParams.get("service") === "moodle") {
        return response.writeHead(200, { "content-type": "text/html" }).end(`<p class="validation-summary-errors">${refusal}</p>`);
      }
      return course.respond(request, response);
    };
    backendHandler.respond = fakeTeachingTerm;
    await withDesktop(async desktop => {
      const page = await desktop.firstWindow();
      await expect(await signInToSchool(page)).toHaveCount(0);
      await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
      await page.getByRole("button", { name: /^Networks/ }).first().click();
      await page.getByRole("button", { name: "Materials 1" }).click();
      const panel = page.getByRole("dialog", { name: "Materials" });
      await panel.getByRole("button", { name: "Handout", exact: true }).click();
      await expect(panel.getByRole("alert")).toHaveText(first);
      // Nothing is posted while the app waits.
      await panel.getByRole("button", { name: "Handout", exact: true }).click();
      await expect(panel.getByRole("alert")).toHaveText(waiting);
    }, testInfo, { ...desktopOptions, testKeystore: "available" });
  });
}

/** Records what the app asks the system to open. */
async function recordOpenedFiles(desktop: ElectronApplication) {
  await desktop.evaluate(({ shell }) => {
    const opened = globalThis as unknown as { openedPaths: string[] };
    opened.openedPaths = [];
    shell.openPath = async path => { opened.openedPaths.push(path); return ""; };
  });
  return () => desktop.evaluate(() => (globalThis as unknown as { openedPaths: string[] }).openedPaths);
}

/** How many requests to open a file the app has finished with from now on. */
async function countFileAnswers(desktop: ElectronApplication) {
  await desktop.evaluate(({ ipcMain }) => {
    const handlers = Reflect.get(ipcMain, "_invokeHandlers") as Map<string, (...args: unknown[]) => Promise<unknown>>;
    const open = handlers.get("timetable:open-course-file")!;
    Reflect.set(ipcMain, "fileAnswers", 0);
    handlers.set("timetable:open-course-file", async (...args) => {
      try { await open(...args); } finally { Reflect.set(ipcMain, "fileAnswers", Reflect.get(ipcMain, "fileAnswers") + 1); }
    });
  });
  return () => desktop.evaluate(({ ipcMain }) => Reflect.get(ipcMain, "fileAnswers") as number);
}

async function savedDownloads(testInfo: TestInfo) {
  const saved: string[] = [];
  const directory = desktopProfilePath(testInfo, "feature-cache", "personal", "moodle-downloads");
  for await (const entry of glob("**/*", { cwd: directory, withFileTypes: true })) {
    if (entry.isFile()) saved.push(entry.name);
  }
  return saved.sort();
}

const moodleFile = (filename: string, mimetype?: string) => ({
  type: "file", filename, mimetype, fileurl: "https://moodle2.ntust.edu.tw/webservice/pluginfile.php/3/" + filename,
});

const materialsWith = (files: ReturnType<typeof moodleFile>[]) => JSON.stringify([{ id: 1, name: "Week one", modules:
  files.map((file, index) => ({
    id: index + 2, instance: index + 2, name: file.filename, modname: "resource", contents: [file],
  })) }]);

// Moodle sends a stored file with the type it lists for it, so another type is a page standing in.
test("a page served in place of a file is neither kept nor opened, as on Mac", async ({
  desktop, page, schoolHandler, backendHandler,
}, testInfo) => {
  const course = fakeMoodleCourse();
  const served = new Map<string, { type: string; body: string }>();
  const requests: string[] = [];
  schoolHandler.respond = (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname.startsWith("/webservice/pluginfile.php/")) {
      const name = url.pathname.split("/").at(-1)!;
      requests.push(name);
      const { type, body } = served.get(name)!;
      return response.writeHead(200, { "content-type": type }).end(body);
    }
    if (url.searchParams.get("wsfunction") === "core_course_get_contents") {
      return response.end(materialsWith([
        moodleFile("notes.pdf", "application/pdf"),
        moodleFile("untyped.txt"),
        moodleFile("unknown.dat", "document/unknown"),
        moodleFile("page.html", "text/html"),
        moodleFile("readme.txt", "Text/Plain; charset=big5"),
      ]));
    }
    return course.respond(request, response);
  };
  backendHandler.respond = fakeTeachingTerm;
  const openedPaths = await recordOpenedFiles(desktop);
  await signInToSchool(page);
  const panel = await openMaterials(page);
  const click = (name: string) => panel.getByRole("button", { name, exact: true }).click();
  const signInPage = { type: "text/html; charset=utf-8", body: "<html>Please log in</html>" };

  for (const [name, answer, detail] of [
    ["notes.pdf", signInPage, "text/html"],
    ["notes.pdf", { type: "application/octet-stream", body: "other bytes" }, "application/octet-stream"],
    ["untyped.txt", signInPage, "text/html"],
    ["unknown.dat", { type: " TEXT/HTML ", body: "<html></html>" }, "text/html"],
  ] as const) {
    served.set(name, answer);
    await click(name);
    await expect(panel.getByRole("listitem").filter({ hasText: name }).getByRole("alert"), name + " " + detail)
      .toHaveText("Moodle returned a malformed response: " + detail);
  }
  expect(await openedPaths()).toEqual([]);
  expect(await savedDownloads(testInfo)).toEqual([]);

  // Nothing was kept, so the next click asks the school again and opens what it sends.
  const real: [string, string, string][] = [
    ["notes.pdf", "application/pdf", "course bytes"],
    ["untyped.txt", "text/plain", "plain bytes"],
    ["unknown.dat", "application/octet-stream", "unknown bytes"],
    ["page.html", "text/html; charset=utf-8", "<h1>Handout</h1>"],
    ["readme.txt", "text/plain; charset=utf-8", "read me"],
  ];
  for (const [index, [name, type, body]] of real.entries()) {
    served.set(name, { type, body });
    await click(name);
    await expect.poll(async () => (await openedPaths()).length, name).toBe(index + 1);
    expect(await readFile((await openedPaths())[index], "utf8"), name).toBe(body);
  }
  expect(requests.filter(name => name === "notes.pdf")).toHaveLength(3);
  await expect(panel.getByRole("alert")).toHaveCount(0);
});

test("an announcement attachment is held to the type its post lists", async ({
  desktop, page, schoolHandler, backendHandler,
}, testInfo) => {
  const course = fakeMoodleCourse();
  let answer = { type: "text/html", body: "<html>Please log in</html>" };
  schoolHandler.respond = (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname.startsWith("/webservice/pluginfile.php/")) {
      return response.writeHead(200, { "content-type": answer.type }).end(answer.body);
    }
    if (url.searchParams.get("wsfunction") === "mod_forum_get_forum_discussions") {
      return response.end(JSON.stringify({ discussions: [{ discussion: 9, name: "Bulletin", message: "See the notes",
        attachments: [moodleFile("notes.pdf", "application/pdf")] }] }));
    }
    return course.respond(request, response);
  };
  backendHandler.respond = fakeTeachingTerm;
  const openedPaths = await recordOpenedFiles(desktop);
  await signInToSchool(page);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  await page.getByRole("button", { name: /Announcements.*1/ }).click();
  await page.getByRole("button", { name: /^Bulletin/ }).click();
  const article = page.getByRole("article");
  const attachment = article.getByRole("button", { name: "notes.pdf", exact: true });

  await attachment.click();
  await expect(article.getByRole("alert")).toHaveText("Moodle returned a malformed response: text/html");
  // Without a listed type this would pass, as anything but a page does.
  answer = { type: "application/octet-stream", body: "other bytes" };
  await attachment.click();
  await expect(article.getByRole("alert")).toHaveText("Moodle returned a malformed response: application/octet-stream");
  expect(await openedPaths()).toEqual([]);
  expect(await savedDownloads(testInfo)).toEqual([]);

  answer = { type: "application/pdf", body: "course bytes" };
  await attachment.click();
  await expect.poll(async () => (await openedPaths()).length).toBe(1);
  expect(await readFile((await openedPaths())[0], "utf8")).toBe("course bytes");
  await expect(article.getByRole("alert")).toHaveCount(0);
});

test("materials saved without a listed type still open their files", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  const course = fakeMoodleCourse();
  let offline = false;
  let body = { type: "text/html", text: "<html>Please log in</html>" };
  schoolHandler.respond = (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname.startsWith("/webservice/pluginfile.php/")) {
      return response.writeHead(200, { "content-type": body.type }).end(body.text);
    }
    if (url.searchParams.get("wsfunction") === "core_course_get_contents") {
      if (offline) return void response.destroy();
      return response.end(materialsWith([moodleFile("notes.pdf", "application/pdf")]));
    }
    return course.respond(request, response);
  };
  backendHandler.respond = fakeTeachingTerm;
  const options = { ...desktopOptions, testKeystore: "available" as const };
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await expect(await signInToSchool(page)).toHaveCount(0);
    await expect((await openMaterials(page)).getByRole("button", { name: "notes.pdf", exact: true })).toBeVisible();
  }, testInfo, options);

  // As the release before this one saved them: no file says what type Moodle lists for it.
  const moodle = desktopProfilePath(testInfo, "feature-cache", "personal", "moodle");
  let path = "";
  for await (const saved of glob("*/materials/1142cs200001.json", { cwd: moodle })) path = join(moodle, saved);
  await writeFile(path, JSON.stringify({ lastUpdatedAt: new Date().toISOString(), data: [
    { id: 1, name: "Week one", number: 1, materials: [{ id: 2, name: "Old handout", module: "resource", files: [
      { name: "notes.pdf", url: moodleFile("notes.pdf").fileurl },
    ] }] },
  ] }));
  offline = true;

  await withDesktop(async desktop => {
    const openedPaths = await recordOpenedFiles(desktop);
    const panel = await openMaterials(await desktop.firstWindow());
    const handout = panel.getByRole("button", { name: "Old handout", exact: true });
    await handout.click();
    await expect(panel.getByRole("listitem").getByRole("alert"))
      .toHaveText("Moodle returned a malformed response: text/html");
    body = { type: "application/x-anything", text: "course bytes" };
    await handout.click();
    await expect.poll(async () => (await openedPaths()).length).toBe(1);
  }, testInfo, options);
});

/** A backend that will not sign the student in, so that TigerSync offers "sign in again". */
const backendWithoutSignIn: RequestListener = (request, response) => {
  if (request.url !== "/v4/auth/login") return fakeTeachingTerm(request, response);
  request.resume();
  response.writeHead(503, { "content-type": "application/json" }).end(JSON.stringify({ error: "fixture_unavailable" }));
};

async function openMaterials(page: Page) {
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  await page.getByRole("button", { name: /^Materials \d+$/ }).click();
  return page.getByRole("dialog", { name: "Materials" });
}

const otherStudentId = "FIXTURE-OTHER";
/** Inside the term `fakeTeachingTerm` serves. */
const startsAt = Date.parse("2027-03-01T09:00:00+08:00");

interface Fixtures {
  desktopOptions: NonNullable<Parameters<typeof withDesktop>[2]>;
  schoolHandler: { respond: RequestListener };
  backendHandler: { respond: RequestListener };
}

interface SignInHeld {
  desktop: ElectronApplication;
  page: Page;
  settings: Page;
  panel: Locator;
  handout: Locator;
  school: {
    holding: boolean; held: (() => void)[];
    holdingFiles: boolean; heldFiles: (() => void)[];
    holdingReads: boolean; heldReads: (() => void)[];
    /** The school no longer takes any password. */
    refuses: boolean;
  };
  /** Every password post the school has had, in order. */
  posts: { studentId: string; password: string; service: string }[];
  fileRequests: () => number;
  openedPaths: () => Promise<string[]>;
  /** Answers the held password post and lets the later ones through. */
  release(): void;
}

/**
 * A typed sign-in from the settings window, held at the school, with the main window's Materials
 * page open behind it and the Moodle token run out (or, with `connected` false, no school
 * connection at all). The sign-in screen covers only its own window, so a file can be asked for
 * from the other one while the sign-in runs (#201 with #202).
 */
async function duringTypedSignIn(
  { connected = true, typed, beforeTyping }: {
    connected?: boolean; typed?: Parameters<typeof signInToSchool>[1];
    beforeTyping?: (page: Page, school: SignInHeld["school"]) => Promise<void>;
  },
  { desktopOptions, schoolHandler, backendHandler }: Fixtures, testInfo: TestInfo,
  run: (held: SignInHeld) => Promise<void>,
) {
  const course = fakeMoodleCourse();
  const school: SignInHeld["school"] = { holding: false, held: [], holdingFiles: false, heldFiles: [],
    holdingReads: false, heldReads: [], refuses: false };
  const posts: SignInHeld["posts"] = [];
  let fileRequests = 0;
  schoolHandler.respond = async (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    const signIn = request.method === "POST" && url.pathname === "/account/login";
    const file = url.pathname.startsWith("/webservice/pluginfile.php/");
    if (url.searchParams.get("wsfunction") === "core_course_get_contents") {
      const answer = () => response.end(materialsWith([moodleFile("notes.pdf", "application/pdf")])
        .replace('"name":"notes.pdf","modname"', '"name":"Handout","modname"'));
      return void (school.holdingReads ? school.heldReads.push(answer) : answer());
    }
    if (!signIn && !file) return course.respond(request, response);
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const fields = new URLSearchParams(Buffer.concat(chunks).toString());
    if (file) {
      fileRequests += 1;
      const answer = fields.get("token") === course.state.token
        ? () => response.writeHead(200, { "content-type": "application/pdf" }).end("course bytes")
        : () => response.writeHead(200, { "content-type": "application/json" })
          .end(JSON.stringify({ errorcode: "invalidtoken", error: "Invalid token", stacktrace: null, debuginfo: null }));
      if (school.holdingFiles) school.heldFiles.push(answer);
      else answer();
      return;
    }
    posts.push({ studentId: fields.get("Username") ?? "", password: fields.get("Password") ?? "",
      service: url.searchParams.get("service") ?? "" });
    const answer = () => {
      if (school.refuses) {
        return void response.writeHead(200, { "content-type": "text/html" }).end(
          '<div class="validation-summary-errors">Refused</div>' +
          '<form id="loginForm" action="/account/login"><input name="Username"><input name="Password"></form>');
      }
      // The fake school knows one student, so the other one signs in as far as it can tell.
      if (fields.get("Username") === otherStudentId) fields.set("Username", fakeStudentId);
      course.respond(Object.assign(Readable.from([Buffer.from(fields.toString())]), {
        method: request.method, url: request.url, headers: request.headers,
      }) as unknown as IncomingMessage, response);
    };
    if (school.holding) school.held.push(answer);
    else answer();
  };
  backendHandler.respond = backendWithoutSignIn;
  const options = { ...desktopOptions, testKeystore: "available" as const };
  // Longer than the default, as in `tigerduck-revoked.spec.ts`: a launch's first sign-in goes through the
  // school, Moodle and the backend before the screen closes, and ran past 5 s under load.
  const launchSignIn = { timeout: 15_000 };
  if (!connected) {
    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      await expect(await signInToSchool(page)).toHaveCount(0, launchSignIn);
      await expect((await openMaterials(page)).getByRole("button", { name: "Handout", exact: true })).toBeVisible();
    }, testInfo, options);
    // The next launch's own sign-in is refused, which leaves no school connection.
    school.refuses = true;
  }

  await withDesktop(async (desktop) => {
    const openedPaths = await recordOpenedFiles(desktop);
    const page = await desktop.firstWindow();
    if (connected) await expect(await signInToSchool(page)).toHaveCount(0, launchSignIn);
    else await expect.poll(() => mainClockWaits(desktop)).toContain(10_000);
    const panel = await openMaterials(page);
    const handout = panel.getByRole("button", { name: "Handout", exact: true });
    await expect(handout).toBeVisible();
    const settings = await openSettings(desktop, page, "tigersync");
    // Like Mac, the settings offer this only when no saved password can sign in by itself, so the
    // saved one is moved aside until the sign-in screen is open.
    const saved = desktopProfilePath(testInfo, "school-credentials.json");
    await rename(saved, `${saved}.aside`);
    await settings.getByRole("button", { name: "Sign in again", exact: true }).click();
    await expect(await loginScreen(settings)).toBeVisible();
    await rename(`${saved}.aside`, saved);
    school.refuses = false;
    school.holding = true;
    await beforeTyping?.(page, school);
    await signInToSchool(settings, typed);
    await expect.poll(() => school.held.length).toBe(1);
    course.state.token = "fixture-replacement-token";

    await run({
      desktop, page, settings, panel, handout, school, posts, openedPaths,
      fileRequests: () => fileRequests,
      release() { school.holding = false; school.held.shift()!(); },
    });
  }, testInfo, { ...options, mainClockStartsAt: startsAt });
}

/** An accepted sign-in redraws the main window, which closes the page the file was on. */
async function reopenMaterials(page: Page) {
  await expect(page.getByRole("dialog", { name: "Materials" })).toHaveCount(0);
  await openMaterials(page);
}

const downloadsUnderWay = (page: Page) => page.evaluate(() => window.tigerDuck.getCourseDownloads());
const ring = (panel: Locator) => panel.getByRole("progressbar", { name: "Handout" });
const cancelButton = (panel: Locator) => panel.getByRole("button", { name: "Cancel Handout", exact: true });

/** Clicks the file and waits until it shows that it waits for the sign-in. */
async function askAndWait({ handout, panel, fileRequests }: SignInHeld, connected: boolean) {
  await handout.click();
  // The token that ran out is only found out by asking with it.
  if (connected) await expect.poll(fileRequests).toBe(1);
  await delay(500);
  await expect(ring(panel)).toBeVisible();
}

for (const connected of [true, false]) {
  const state = connected ? "whose Moodle token ran out" : "with no school connection";

  // Mac's row shows its progress from the click until the download ends. The accepted sign-in redraws
  // the main window, which closes the page, so a file that arrives after that is kept and not opened.
  test(`a file asked for ${state} during a typed sign-in shows its ring and downloads once after it`, async ({
    desktopOptions, schoolHandler, backendHandler,
  }, testInfo) => {
    await duringTypedSignIn({ connected }, { desktopOptions, schoolHandler, backendHandler }, testInfo, async held => {
      const { desktop, page, settings, panel, handout, school, fileRequests, openedPaths } = held;
      const answered = await countFileAnswers(desktop);
      await askAndWait(held, connected);
      // Asked for again while it waits, it is still the one download.
      await page.evaluate(() => window.tigerDuck.openCourseFile("1142", "CS200001",
        "https://moodle2.ntust.edu.tw/webservice/pluginfile.php/3/notes.pdf"));
      expect(await downloadsUnderWay(page)).toHaveLength(1);

      // The school holds the file until the redraw has closed the page. The page is opened again only
      // after the download has ended: opening it would itself tell that an earlier page was left.
      school.holdingFiles = true;
      held.release();
      await expect(await loginScreen(settings)).toHaveCount(0);
      await expect.poll(() => school.heldFiles.length).toBe(1);
      await expect(panel).toHaveCount(0);
      school.holdingFiles = false;
      school.heldFiles.shift()!();
      // The click is answered, after the repeated request, only once it is settled whether to open the file.
      await expect.poll(answered).toBe(2);
      expect(await downloadsUnderWay(page)).toEqual([]);
      expect(await savedDownloads(testInfo)).toEqual(["notes.pdf"]);
      await reopenMaterials(page);
      await expect(ring(panel)).toHaveCount(0);
      const requests = connected ? 2 : 1;
      expect(fileRequests()).toBe(requests);
      expect(await openedPaths()).toEqual([]);

      await handout.click();
      await expect.poll(async () => (await openedPaths()).length).toBe(1);
      expect(fileRequests()).toBe(requests);
      expect(await readFile((await openedPaths())[0], "utf8")).toBe("course bytes");
    });
  });

  // Mac's second click cancels the download, wherever it has got to.
  test(`a second click cancels a file ${state} that waits for a sign-in, and a later click starts anew`, async ({
    desktopOptions, schoolHandler, backendHandler,
  }, testInfo) => {
    await duringTypedSignIn({ connected }, { desktopOptions, schoolHandler, backendHandler }, testInfo, async held => {
      const { page, settings, panel, handout, posts, fileRequests, openedPaths } = held;
      await askAndWait(held, connected);
      await cancelButton(panel).click();
      await expect(ring(panel)).toHaveCount(0);
      expect(await downloadsUnderWay(page)).toEqual([]);
      const requests = fileRequests();

      held.release();
      await expect(await loginScreen(settings)).toHaveCount(0);
      await delay(1000);
      expect(fileRequests()).toBe(requests);
      expect(await openedPaths()).toEqual([]);
      expect(await savedDownloads(testInfo)).toEqual([]);

      const postsBefore = posts.length;
      await reopenMaterials(page);
      await handout.click();
      await expect.poll(async () => (await openedPaths()).length).toBe(1);
      expect(posts).toHaveLength(postsBefore);
    });
  });

  // A sign-out ends the download. It must not wait for one that waits for the sign-in it ends.
  for (const [ending, end] of [
    ["signing out", (page: Page) => page.evaluate(() => window.tigerDuck.signOut())],
    ["clearing the Moodle data", (page: Page) => page.evaluate(() => window.tigerDuck.clearMoodleCache())],
  ] as const) {
    test(`${ending} ends a file ${state} that waits for a sign-in, without waiting for the sign-in`, async ({
      desktopOptions, schoolHandler, backendHandler,
    }, testInfo) => {
      await duringTypedSignIn({ connected }, { desktopOptions, schoolHandler, backendHandler }, testInfo, async held => {
        const { page, school, posts, fileRequests, openedPaths } = held;
        await askAndWait(held, connected);
        const requests = fileRequests();
        let ended = false;
        // Should the end wait for the sign-in, the app closes on it, and the check below says so.
        void end(page).then(() => { ended = true; }, () => {});
        await expect.poll(() => ended, ending + " finishes while the sign-in is held").toBe(true);
        expect(school.held).toHaveLength(1);
        expect(await downloadsUnderWay(page)).toEqual([]);
        const postsBefore = posts.length;

        held.release();
        await delay(1500);
        expect(fileRequests()).toBe(requests);
        expect(await openedPaths()).toEqual([]);
        expect(await savedDownloads(testInfo)).toEqual([]);
        // A signed-out student's sign-in posts nothing more, and neither does their download.
        if (ending === "signing out") expect(posts).toHaveLength(postsBefore);
      });
    });
  }
}

// A refused typed password says nothing about the saved one. Mac renews the token with the saved
// password then, and the download goes on.
test("a file that waited for a typed sign-in the school refuses downloads with the saved password", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  await duringTypedSignIn({ typed: { password: "wrong password" } },
    { desktopOptions, schoolHandler, backendHandler }, testInfo, async held => {
      const { settings, panel, posts, openedPaths } = held;
      await askAndWait(held, true);
      const postsBefore = posts.length;
      held.release();
      await expect(settings.getByRole("alert")).toBeVisible();
      await expect.poll(async () => (await openedPaths()).length).toBe(1);
      expect(posts.slice(postsBefore)).toEqual([{ studentId: fakeStudentId, password: fakePassword, service: "moodle" }]);
      await expect(ring(panel)).toHaveCount(0);
      await expect(panel.getByRole("alert")).toHaveCount(0);
    });
});

// Mac's second click and its clearing cancel the download's task, so nothing more starts for it.
// The test above is the control: left waiting, the file has the saved password posted.
for (const [ending, end] of [
  ["a cancel", ({ panel }: SignInHeld) => cancelButton(panel).click()],
  ["clearing the Moodle data", ({ page }: SignInHeld) => page.evaluate(() => window.tigerDuck.clearMoodleCache())],
] as const) {
  test(`after ${ending}, a file that waited has no saved password posted when the typed sign-in is refused`, async ({
    desktopOptions, schoolHandler, backendHandler,
  }, testInfo) => {
    await duringTypedSignIn({ typed: { password: "wrong password" } },
      { desktopOptions, schoolHandler, backendHandler }, testInfo, async held => {
        const { page, settings, posts, openedPaths } = held;
        await askAndWait(held, true);
        await end(held);
        await expect.poll(() => downloadsUnderWay(page)).toEqual([]);
        const postsBefore = posts.length;
        held.release();
        await expect(settings.getByRole("alert")).toBeVisible();
        // The school has one password post at a time, so it gets another typed one only after
        // any renewal that the refusal started.
        await signInToSchool(settings, { password: "another wrong password" });
        await expect.poll(() => posts.at(-1)?.password).toBe("another wrong password");
        expect(posts.slice(postsBefore))
          .toEqual([{ studentId: fakeStudentId, password: "another wrong password", service: "courses" }]);
        expect(await openedPaths()).toEqual([]);
        expect(await savedDownloads(testInfo)).toEqual([]);
      });
  });
}

test("a file that waited says when the saved password is refused too, and downloads after a sign-in", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  await duringTypedSignIn({}, { desktopOptions, schoolHandler, backendHandler }, testInfo, async held => {
    const { page, settings, panel, handout, school, openedPaths } = held;
    await askAndWait(held, true);
    school.refuses = true;
    held.release();
    await expect(settings.getByRole("alert")).toBeVisible();
    const refused = "Auto sign-in failed";
    await expect(panel.getByRole("alert")).toHaveText(refused);
    await expect(ring(panel)).toHaveCount(0);
    await handout.click();
    await expect(panel.getByRole("alert")).toHaveText(refused);
    expect(await openedPaths()).toEqual([]);

    school.refuses = false;
    await signInToSchool(settings);
    await expect(await loginScreen(settings)).toHaveCount(0);
    await reopenMaterials(page);
    await handout.click();
    await expect.poll(async () => (await openedPaths()).length).toBe(1);
  });
});

// The sign-in ends the earlier student's session before it posts. Like Mac, whose main window then shows
// the sign-in view (MacRootView.swift), no window keeps that student's pages while the new one is checked.
test("signing in as another student takes the first one's pages from every window before it has an answer", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  // A read of the first student's page is under way as their account goes.
  const beforeTyping = async (page: Page, school: SignInHeld["school"]) => {
    school.holdingReads = true;
    await page.keyboard.press("Control+r");
    await expect.poll(() => school.heldReads.length).toBe(1);
  };
  await duringTypedSignIn({ typed: { studentId: otherStudentId }, beforeTyping },
    { desktopOptions, schoolHandler, backendHandler }, testInfo, async held => {
      const { page, settings, school, posts, fileRequests, openedPaths } = held;
      expect(posts.at(-1)?.studentId).toBe(otherStudentId);
      await expect(await loginScreen(page)).toBeVisible();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page.getByText("Handout")).toHaveCount(0);

      // The departed student's read is answered only now: nothing of it is saved.
      school.holdingReads = false;
      school.heldReads.shift()!();
      // A file of theirs asked for from that window now is refused.
      const asked = await page.evaluate(() => window.tigerDuck.openCourseFile("1142", "CS200001",
        "https://moodle2.ntust.edu.tw/webservice/pluginfile.php/3/notes.pdf").then(() => "answered", () => "refused"));
      expect(asked).toBe("refused");
      await delay(500);
      expect(await page.evaluate(() => window.tigerDuck.getMoodleCacheSize())).toBe(0);
      await expect(page.getByRole("dialog")).toHaveCount(0);

      held.release();
      await expect(await loginScreen(settings)).toHaveCount(0);
      await expect(await loginScreen(page)).toHaveCount(0);
      await expect(page.getByRole("dialog")).toHaveCount(0);
      expect(await page.evaluate(() => window.tigerDuck.getSchoolStudentId())).toBe(otherStudentId);
      expect(fileRequests()).toBe(0);
      expect(await openedPaths()).toEqual([]);
      expect(await savedDownloads(testInfo)).toEqual([]);
    });
});

// A sign-in that cannot save its TigerSync choice is undone without clearing the account's data, so
// the download under way is not aborted: the sign-out alone has to keep the file from being saved.
for (const [next, nextStudentId] of [
  ["another student", otherStudentId],
  ["the same student", fakeStudentId],
] as const) {
  test(`a file that waited is neither saved nor opened after a sign-out, when ${next} signs in again`, async ({
    desktopOptions, schoolHandler, backendHandler,
  }, testInfo) => {
    await duringTypedSignIn({}, { desktopOptions, schoolHandler, backendHandler }, testInfo, async held => {
      const { desktop, page, settings, school, openedPaths } = held;
      const answered = await countFileAnswers(desktop);
      const studentId = () => page.evaluate(() => window.tigerDuck.getSchoolStudentId());
      await askAndWait(held, true);
      school.holdingFiles = true;
      held.release();
      await expect.poll(() => school.heldFiles.length).toBe(1);
      await expect(await loginScreen(settings)).toHaveCount(0);
      await page.evaluate(() => window.tigerDuck.signOut());
      await expect.poll(studentId).toBeNull();

      await signInToSchool(page, { studentId: nextStudentId });
      await expect(await loginScreen(page)).toHaveCount(0);
      expect(await studentId()).toBe(nextStudentId);
      school.holdingFiles = false;
      school.heldFiles.shift()!();
      await expect.poll(answered).toBe(1);
      // Neither the file nor the part of it that had arrived.
      expect(await savedDownloads(testInfo)).toEqual([]);
      expect(await openedPaths()).toEqual([]);
    });
  });
}

// Mac keeps a failed download's message with the file, not with the page (MoodleFileDownloads.swift:35, 63),
// until the file is asked for again (74) or downloads are cancelled by a sign-out or a cache clear (95-99).
test("a failed download's message stays until the file is asked for again or the data is cleared", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  const course = fakeMoodleCourse();
  let failing = true;
  schoolHandler.respond = (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname.startsWith("/webservice/pluginfile.php/")) {
      return failing ? response.writeHead(500).end() : response.writeHead(200, { "content-type": "application/pdf" }).end("bytes");
    }
    if (url.searchParams.get("wsfunction") === "core_course_get_contents") {
      return response.end(materialsWith([moodleFile("notes.pdf", "application/pdf")]));
    }
    return course.respond(request, response);
  };
  backendHandler.respond = fakeTeachingTerm;
  await withDesktop(async desktop => {
    await recordOpenedFiles(desktop);
    const page = await desktop.firstWindow();
    await expect(await signInToSchool(page)).toHaveCount(0);
    let panel = await openMaterials(page);
    const message = "Moodle returned an unexpected HTTP status: 500";
    const file = () => panel.getByRole("button", { name: "notes.pdf", exact: true });
    const fail = async () => {
      failing = true;
      await file().click();
      await expect(panel.getByRole("alert")).toHaveText(message);
    };
    const closePanel = async () => {
      await panel.getByRole("button", { name: "Back", exact: true }).click();
      await page.mouse.click(5, 5);
      await expect(page.getByRole("dialog")).toHaveCount(0);
    };

    await fail();
    await panel.getByRole("button", { name: "Back", exact: true }).click();
    await page.getByRole("button", { name: /^Materials \d+$/ }).click();
    await expect(panel.getByRole("alert")).toHaveText(message);
    await closePanel();
    panel = await openMaterials(page);
    await expect(panel.getByRole("alert")).toHaveText(message);

    failing = false;
    await file().click();
    await expect(panel.getByRole("alert")).toHaveCount(0);
    await closePanel();
    panel = await openMaterials(page);
    await expect(file()).toBeVisible();
    await expect(panel.getByRole("alert")).toHaveCount(0);

    // Clearing the data takes the saved copy too, so the next request reaches the school again.
    await page.evaluate(() => window.tigerDuck.clearMoodleCache());
    await closePanel();
    panel = await openMaterials(page);
    await fail();
    await page.evaluate(() => window.tigerDuck.clearMoodleCache());
    await closePanel();
    panel = await openMaterials(page);
    await expect(file()).toBeVisible();
    await expect(panel.getByRole("alert")).toHaveCount(0);

    await fail();
    await closePanel();
    await signOutInSettings(desktop, page);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(await signInToSchool(page)).toHaveCount(0);
    panel = await openMaterials(page);
    await expect(file()).toBeVisible();
    await expect(panel.getByRole("alert")).toHaveCount(0);
  }, testInfo, { ...desktopOptions, testKeystore: "available" });
});

// Mac's download renews only the Moodle token, and a sign-in page that comes back without naming a wrong
// password is its `signInNotAccepted` (MoodleTokenHarvest.swift:219-223, MoodleWebserviceError.swift:47-48).
test("a download whose sign-in gets an error page without details says the automatic sign-in failed", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  test.slow();
  const course = fakeMoodleCourse();
  let errorPage = false;
  schoolHandler.respond = (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.searchParams.get("wsfunction") === "core_course_get_contents") {
      return response.end(materialsWith([moodleFile("notes.pdf", "application/pdf")]));
    }
    if (errorPage && request.method === "POST" && url.pathname === "/account/login") {
      request.resume();
      return response.writeHead(200, { "content-type": "text/html; charset=utf-8" })
        .end('<div class="validation-summary-errors">Something went wrong</div>');
    }
    return course.respond(request, response);
  };
  backendHandler.respond = fakeTeachingTerm;
  const options = { ...desktopOptions, testKeystore: "available" as const };
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await expect(await signInToSchool(page)).toHaveCount(0);
    await expect((await openMaterials(page)).getByRole("button", { name: "notes.pdf", exact: true })).toBeVisible();
  }, testInfo, options);
  // The next launch's own sign-in gets the error page, which leaves no school connection.
  errorPage = true;
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    const panel = await openMaterials(page);
    await panel.getByRole("button", { name: "notes.pdf", exact: true }).click();
    await expect(panel.getByRole("alert").filter({ hasText: "sign-in failed" })).toHaveText("Auto sign-in failed");
  }, testInfo, options);
});
