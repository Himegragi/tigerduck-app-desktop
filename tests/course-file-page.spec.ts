import type { ElectronApplication, Page, TestInfo } from "@playwright/test";
import { glob } from "node:fs/promises";
import type { RequestListener } from "node:http";
import { desktopProfilePath } from "./fixtures/electron";
import { fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { fakeMoodleCourse } from "./fixtures/moodle-course";
import { expect, test } from "./fixtures/network";
import { loginScreen, signInToSchool } from "./fixtures/sign-in";

test.use({ systemLanguages: ["en-US"] });

// Like Mac's `MoodleFileOpener.isOnScreen`, a finished download opens only while the page its file
// was asked on is still open. Either way the copy is kept.

const moodleFile = (filename: string) => ({
  type: "file", filename, fileurl: "https://moodle2.ntust.edu.tw/webservice/pluginfile.php/3/" + filename,
});

/** A course with a file on the materials page, one in a folder, one to reveal and one on an announcement. */
function fakeFileSchool() {
  const course = fakeMoodleCourse();
  const requests: string[] = [];
  const held: (() => void)[] = [];
  const state = { expired: false };
  const respond: RequestListener = (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname.startsWith("/webservice/pluginfile.php/")) {
      requests.push(url.pathname.split("/").at(-1)!);
      held.push(() => response.writeHead(200, { "content-type": "application/octet-stream" }).end("course bytes"));
      return;
    }
    const operation = url.searchParams.get("wsfunction");
    if (operation === "core_course_get_contents") {
      if (state.expired) return response.end(JSON.stringify({ errorcode: "invalidtoken" }));
      return response.end(JSON.stringify([{ id: 1, name: "Week one", modules: [
        { id: 2, instance: 2, name: "Handout", modname: "resource", contents: [moodleFile("notes.pdf")] },
        { id: 3, instance: 3, name: "Script", modname: "resource", contents: [moodleFile("setup.sh")] },
        { id: 4, instance: 4, name: "Examples", modname: "folder", contents: [moodleFile("example.txt")] },
        { id: 5, instance: 5, name: "Reading", modname: "url", contents: [{ type: "url", fileurl: "https://example.edu/" }] },
      ] }]));
    }
    if (operation === "mod_forum_get_forum_discussions") {
      return response.end(JSON.stringify({ discussions: [{ discussion: 9, name: "Bulletin", message: 'See the <a href="https://example.edu/notes">notes online</a>',
        attachments: [moodleFile("notes.pdf")] }] }));
    }
    return course.respond(request, response);
  };
  return { respond, requests, release: () => held.shift()!(), held, state };
}

/** Records what the app asks the system to open or to show in its folder, and each file request it answers. */
async function recordSystem(desktop: ElectronApplication) {
  await desktop.evaluate(({ ipcMain, shell }) => {
    const seen = { opened: [] as string[], shown: [] as string[], answered: 0 };
    Reflect.set(globalThis, "courseFiles", seen);
    shell.openPath = async path => { seen.opened.push(path.split(/[\\/]/).at(-1)!); return ""; };
    shell.showItemInFolder = path => { seen.shown.push(path.split(/[\\/]/).at(-1)!); };
    const handlers = Reflect.get(ipcMain, "_invokeHandlers") as Map<string, (...args: unknown[]) => Promise<unknown>>;
    const open = handlers.get("timetable:open-course-file")!;
    handlers.set("timetable:open-course-file", async (...args) => {
      try { await open(...args); } finally { seen.answered += 1; }
    });
  });
  return () => desktop.evaluate(() =>
    Reflect.get(globalThis, "courseFiles") as { opened: string[]; shown: string[]; answered: number });
}

async function savedDownloads(testInfo: TestInfo) {
  const saved: string[] = [];
  const directory = desktopProfilePath(testInfo, "feature-cache", "personal", "moodle-downloads");
  for await (const entry of glob("**/*", { cwd: directory, withFileTypes: true })) {
    if (entry.isFile()) saved.push(entry.name);
  }
  return saved;
}

async function openCourse(page: Page) {
  await signInToSchool(page);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
}

const materialsEntry = (page: Page) => page.getByRole("button", { name: /^Materials \d+$/ });
const materials = (page: Page) => page.getByRole("dialog", { name: "Materials" });

async function openAnnouncement(page: Page) {
  await page.getByRole("button", { name: /Announcements.*1/ }).click();
  await page.getByRole("button", { name: /^Bulletin/ }).click();
}

const back = (page: Page) => page.getByRole("dialog").getByRole("button", { name: "Back", exact: true }).click();

/** From a page of the panel, the way out is back to the course and then a click beside the panel. */
async function closePanel(page: Page) {
  await back(page);
  await expect(materials(page)).toHaveCount(0);
  await page.mouse.click(5, 5);
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

const reopenPanel = async (page: Page) => {
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  await materialsEntry(page).click();
};

const cases = [
  {
    leaving: "closing the panel", file: "setup.sh", button: "Script",
    open: async (page: Page) => { await materialsEntry(page).click(); },
    leave: closePanel,
    again: reopenPanel,
  },
  {
    leaving: "going back from the materials page", file: "notes.pdf", button: "Handout",
    open: async (page: Page) => { await materialsEntry(page).click(); },
    leave: async (page: Page) => {
      await back(page);
      await expect(materials(page)).toHaveCount(0);
    },
    again: async (page: Page) => { await materialsEntry(page).click(); },
  },
  {
    leaving: "going back from an announcement", file: "notes.pdf", button: "notes.pdf",
    open: openAnnouncement,
    leave: async (page: Page) => {
      await back(page);
      await expect(page.getByRole("article")).toHaveCount(0);
    },
    again: async (page: Page) => { await page.getByRole("button", { name: /^Bulletin/ }).click(); },
  },
];

for (const { leaving, file, button, open, leave, again } of cases) {
  test(`${leaving} during a download keeps the file and opens nothing`, async ({
    desktop, page, schoolHandler, backendHandler,
  }, testInfo) => {
    const school = fakeFileSchool();
    schoolHandler.respond = school.respond;
    backendHandler.respond = fakeTeachingTerm;
    const system = await recordSystem(desktop);
    await openCourse(page);
    await open(page);
    await page.getByRole("dialog").getByRole("button", { name: button, exact: true }).click();
    await expect.poll(() => school.held.length).toBe(1);

    await leave(page);
    school.release();
    await expect.poll(async () => (await system()).answered).toBe(1);
    expect(school.requests).toEqual([file]);
    expect(await savedDownloads(testInfo)).toEqual([file]);
    expect(await system()).toMatchObject({ opened: [], shown: [] });

    // Asked for again on a page that stays, the saved copy opens without another request.
    await again(page);
    await page.getByRole("dialog").getByRole("button", { name: button, exact: true }).click();
    await expect.poll(async () => (await system()).answered).toBe(2);
    expect(await system()).toMatchObject(file.endsWith(".sh")
      ? { opened: [], shown: [file] } : { opened: [file], shown: [] });
    expect(school.requests).toEqual([file]);
  });
}

// Mac's page is made anew, so coming back to it does not bring the opening back. A panel opened anew has
// to ask which downloads are under way, while one that stayed open has been told.
for (const { way, leave, again } of [
  { way: "to the page", leave: back, again: async (page: Page) => { await materialsEntry(page).click(); } },
  { way: "to a closed panel", leave: closePanel, again: reopenPanel },
]) {
  test(`coming back ${way} before the download ends shows its ring and opens nothing`, async ({
    desktop, page, schoolHandler, backendHandler,
  }, testInfo) => {
    const school = fakeFileSchool();
    schoolHandler.respond = school.respond;
    backendHandler.respond = fakeTeachingTerm;
    const system = await recordSystem(desktop);
    await openCourse(page);
    await materialsEntry(page).click();
    await materials(page).getByRole("button", { name: "Handout", exact: true }).click();
    await expect.poll(() => school.held.length).toBe(1);

    await leave(page);
    await again(page);
    // The row still shows the download, so another click would cancel it.
    await expect(materials(page).getByRole("progressbar", { name: "Handout" })).toBeVisible();
    await expect(materials(page).getByRole("button", { name: "Cancel Handout", exact: true })).toBeVisible();
    school.release();
    await expect.poll(async () => (await system()).answered).toBe(1);
    expect(school.requests).toEqual(["notes.pdf"]);
    expect(await savedDownloads(testInfo)).toEqual(["notes.pdf"]);
    expect(await system()).toMatchObject({ opened: [], shown: [] });
  });
}

// The page is what counts, not the button that was clicked. Mac lists a folder's files on the
// materials page itself (MoodleMaterialsView.swift:215-217), so desktop's folder page is that page.
const samePage = [
  {
    change: "a search that hides the row", file: "notes.pdf", button: "Handout",
    before: async () => {},
    hide: async (page: Page) => { await materials(page).getByRole("searchbox", { name: "Search" }).fill("nothing"); },
  },
  {
    change: "going back from a folder to the materials list", file: "example.txt", button: "example.txt",
    before: async (page: Page) => { await materials(page).getByRole("button", { name: /^Examples/ }).click(); },
    hide: back,
  },
];

for (const { change, file, button, before, hide } of samePage) {
  test(`${change} leaves the page open, so the finished download opens`, async ({
    desktop, page, schoolHandler, backendHandler,
  }, testInfo) => {
    const school = fakeFileSchool();
    schoolHandler.respond = school.respond;
    backendHandler.respond = fakeTeachingTerm;
    const system = await recordSystem(desktop);
    await openCourse(page);
    await materialsEntry(page).click();
    await before(page);
    const target = page.getByRole("dialog").getByRole("button", { name: button, exact: true });
    await target.click();
    await expect.poll(() => school.held.length).toBe(1);

    await hide(page);
    await expect(target).toHaveCount(0);
    school.release();
    await expect.poll(async () => (await system()).answered).toBe(1);
    expect(school.requests).toEqual([file]);
    expect(await savedDownloads(testInfo)).toEqual([file]);
    expect(await system()).toMatchObject({ opened: [file], shown: [] });
  });
}

// Mac opens only what was asked for last (MoodleFileOpener.swift:86-91); every file still downloads.
for (const [order, first] of [["the earlier file first", 0], ["the later file first", 1]] as const) {
  test(`two files asked for, ${order} to arrive, open only the one clicked last`, async ({
    desktop, page, schoolHandler, backendHandler,
  }, testInfo) => {
    const school = fakeFileSchool();
    schoolHandler.respond = school.respond;
    backendHandler.respond = fakeTeachingTerm;
    const system = await recordSystem(desktop);
    await openCourse(page);
    await materialsEntry(page).click();
    await materials(page).getByRole("button", { name: "Handout", exact: true }).click();
    await expect.poll(() => school.held.length).toBe(1);
    await materials(page).getByRole("button", { name: "Script", exact: true }).click();
    await expect.poll(() => school.held.length).toBe(2);

    school.held.splice(first, 1)[0]();
    await expect.poll(async () => (await system()).answered).toBe(1);
    school.release();
    await expect.poll(async () => (await system()).answered).toBe(2);
    expect((await savedDownloads(testInfo)).sort()).toEqual(["notes.pdf", "setup.sh"]);
    expect(await system()).toMatchObject({ opened: [], shown: ["setup.sh"] });
  });
}

test("a file asked for again before its download shows still opens", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  const school = fakeFileSchool();
  schoolHandler.respond = school.respond;
  backendHandler.respond = fakeTeachingTerm;
  const system = await recordSystem(desktop);
  await openCourse(page);
  await materialsEntry(page).click();
  await materials(page).getByRole("button", { name: "Handout", exact: true }).click();
  await expect.poll(() => school.held.length).toBe(1);
  // A double click reaches the app before the row has turned into a cancel button.
  await page.evaluate(() => { void window.tigerDuck.openCourseFile("1142", "CS200001",
    "https://moodle2.ntust.edu.tw/webservice/pluginfile.php/3/notes.pdf"); });
  await expect.poll(async () => (await system()).answered).toBe(1);
  school.release();
  await expect.poll(async () => (await system()).answered).toBe(2);
  expect(await system()).toMatchObject({ opened: ["notes.pdf"], shown: [] });
});

// Mac drops the pending open when the student does something else on the page (MoodleMaterialsView.swift:64,
// 143, 156-163, 167; MoodleAnnouncementView.swift:48). Desktop's "Show in folder" stands in for Mac's share.
const elsewhere = [
  {
    action: "following a link", open: async (page: Page) => { await materialsEntry(page).click(); },
    file: "Handout",
    act: async (page: Page) => { await materials(page).getByRole("button", { name: "Reading", exact: true }).click(); },
  },
  {
    action: "opening a row in Moodle", open: async (page: Page) => { await materialsEntry(page).click(); },
    file: "Handout",
    act: async (page: Page) => {
      await materials(page).getByText("Reading", { exact: true }).click({ button: "right" });
      await page.getByRole("menuitem", { name: "Open in Moodle" }).click();
    },
  },
  {
    action: "showing another file in its folder", open: async (page: Page) => { await materialsEntry(page).click(); },
    file: "Handout",
    before: async (page: Page) => { await materials(page).getByRole("button", { name: "Script", exact: true }).click(); },
    act: async (page: Page) => {
      await materials(page).getByRole("button", { name: "Script", exact: true }).click({ button: "right" });
      await page.getByRole("menuitem", { name: "Show in folder" }).click();
    },
  },
  {
    action: "following a link in an announcement", open: openAnnouncement, file: "notes.pdf",
    act: async (page: Page) => { await page.getByRole("link", { name: "notes online" }).click(); },
  },
];

for (const { action, open, file, before, act } of elsewhere) {
  test(`${action} during a download keeps the file and opens nothing`, async ({
    desktop, page, schoolHandler, backendHandler,
  }, testInfo) => {
    const school = fakeFileSchool();
    schoolHandler.respond = school.respond;
    backendHandler.respond = fakeTeachingTerm;
    const system = await recordSystem(desktop);
    await desktop.evaluate(({ shell }) => { shell.openExternal = async () => {}; });
    await openCourse(page);
    await open(page);
    let asked = 0;
    if (before) {
      await before(page);
      await expect.poll(() => school.held.length).toBe(1);
      school.release();
      await expect.poll(async () => (await system()).answered).toBe(++asked);
    }
    await page.getByRole("dialog").getByRole("button", { name: file, exact: true }).click();
    await expect.poll(() => school.held.length).toBe(1);
    const { opened, shown } = await system();

    await act(page);
    if (before) await expect.poll(async () => (await system()).shown.length).toBe(shown.length + 1);
    school.release();
    await expect.poll(async () => (await system()).answered).toBe(asked + 1);
    expect(await savedDownloads(testInfo)).toContain("notes.pdf");
    expect((await system()).opened).toEqual(opened);
  });
}

test("asking to sign in again during a download keeps the file and opens nothing over the sign-in screen", async ({
  desktop, page, schoolHandler, backendHandler,
}, testInfo) => {
  const school = fakeFileSchool();
  schoolHandler.respond = school.respond;
  backendHandler.respond = fakeTeachingTerm;
  const system = await recordSystem(desktop);
  await openCourse(page);
  await materialsEntry(page).click();
  await materials(page).getByRole("button", { name: "Handout", exact: true }).click();
  await expect.poll(() => school.held.length).toBe(1);

  school.state.expired = true;
  await page.keyboard.press("Control+r");
  // As on Mac, saved content keeps no notice of its own, so the way to sign in is on the course.
  await expect(materials(page).locator(".moodle-refresh-note button")).toBeVisible();
  await back(page);
  await page.getByRole("dialog").getByRole("button", { name: "Sign in again", exact: true }).click();
  await expect(await loginScreen(page)).toBeVisible();
  school.release();
  await expect.poll(async () => (await system()).answered).toBe(1);
  expect(await savedDownloads(testInfo)).toEqual(["notes.pdf"]);
  expect(await system()).toMatchObject({ opened: [], shown: [] });
});

// docs/agents/personal-caches.md: the session is checked again after each awaited read, for every source.
const sources = [
  {
    source: "materials" as const, cache: "materials",
    open: async (page: Page) => { await materialsEntry(page).click(); await expect(materials(page)).toBeVisible(); },
  },
  {
    source: "news" as const, cache: "news",
    open: async (page: Page) => { await openAnnouncement(page); await expect(page.getByRole("article")).toBeVisible(); },
  },
  {
    source: { forumId: 2, discussionId: 9 }, cache: "discussions",
    open: async (page: Page) => {
      for (const name of [/Forums 2/, /Lab forum/]) await page.getByRole("dialog").getByRole("button", { name }).click();
      await expect(page.getByRole("button", { name: /^Bulletin/ })).toBeVisible();
    },
  },
];

for (const { source, cache, open } of sources) {
  test(`a sign-out while the saved ${cache} are read ends the request for one of their files`, async ({
    desktop, page, schoolHandler, backendHandler,
  }) => {
    const school = fakeFileSchool();
    schoolHandler.respond = school.respond;
    backendHandler.respond = fakeTeachingTerm;
    await openCourse(page);
    await open(page);
    await desktop.evaluate(({ ipcMain, BrowserWindow }, folder) => {
      const fs = process.getBuiltinModule("node:fs/promises") as typeof import("node:fs/promises");
      const readFile = fs.readFile;
      const contents = BrowserWindow.getAllWindows()[0].webContents;
      const signOut = Reflect.get(ipcMain, "_invokeHandlers").get("account:sign-out");
      fs.readFile = (async (...args: Parameters<typeof readFile>) => {
        const data = await readFile(...args);
        if (!String(args[0]).replaceAll("\\", "/").includes(`/${folder}/`)) return data;
        fs.readFile = readFile;
        void signOut({ sender: contents, senderFrame: contents.mainFrame });
        await new Promise(resolve => setTimeout(resolve, 500));
        return data;
      }) as typeof readFile;
    }, cache);
    const asked = page.evaluate(([url, from]) => window.tigerDuck.openCourseFile("1142", "CS200001", url, true, from)
      .then(() => "answered", (error: Error) => error.message),
    ["https://moodle2.ntust.edu.tw/webservice/pluginfile.php/3/notes.pdf", source] as const);
    expect(await asked).toContain("Invalid material request");
  });
}
