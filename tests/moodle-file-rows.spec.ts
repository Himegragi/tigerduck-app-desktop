import type { ElectronApplication, Page } from "@playwright/test";
import type { RequestListener } from "node:http";
import { fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { fakeMoodleCourse } from "./fixtures/moodle-course";
import { expect, test } from "./fixtures/network";
import { signInToSchool } from "./fixtures/sign-in";

test.use({ systemLanguages: ["en-US"] });

// As Mac's `MoodleFileRow`, which course files, announcement attachments and post attachments share
// (Features/CourseMoodle/MoodleFileRow.swift:86-161, 286-322).

const march = Date.UTC(2024, 2, 5, 4) / 1000;
// The app goes by the year in Taipei, which changes 8 hours before the UTC one.
const thisJanuary = Date.UTC(new Date(Date.now() + 8 * 3600_000).getUTCFullYear(), 0, 2, 4) / 1000;
const url = (name: string) => "https://moodle2.ntust.edu.tw/webservice/pluginfile.php/3/" + name;
const file = (filename: string, facts: object = {}) => ({ type: "file", filename, fileurl: url(filename), ...facts });
const attached = { filesize: 1_536_000, timemodified: march };

function fakeSchool(): RequestListener {
  const course = fakeMoodleCourse();
  return (request, response) => {
    const address = new URL(request.url ?? "/", "http://localhost");
    if (address.pathname.startsWith("/webservice/pluginfile.php/")) {
      return response.writeHead(200, { "content-type": "application/octet-stream" }).end("course bytes");
    }
    const operation = address.searchParams.get("wsfunction");
    if (operation === "core_course_get_contents") {
      return response.end(JSON.stringify([{ id: 1, name: "Week one", modules: [
        { id: 2, instance: 2, name: "Handout", modname: "resource", contents: [file("notes.pdf", attached)] },
        { id: 3, instance: 3, name: "Source", modname: "resource", contents: [file("code.tar.gz", { filesize: 512 })] },
        { id: 4, instance: 4, name: "Readme", modname: "resource",
          contents: [file("README", { timemodified: march })] },
        { id: 5, instance: 5, name: "Log", modname: "resource",
          contents: [file("log.txt", { filesize: 2048, timemodified: thisJanuary })] },
      ] }]));
    }
    if (operation === "mod_forum_get_forum_discussions") {
      return response.end(JSON.stringify({ discussions: [{ discussion: 9, name: "Bulletin", message: "Attached",
        attachments: [file("news.pdf", attached)] }] }));
    }
    if (operation === "mod_forum_get_discussion_posts") {
      return response.end(JSON.stringify({ posts: [
        { id: 1, subject: "Opening post", message: "Attached", attachments: [file("post.pdf", attached)] },
      ] }));
    }
    return course.respond(request, response);
  };
}

async function openCourse(page: Page) {
  await signInToSchool(page);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
}

const back = (page: Page) => page.getByRole("dialog").getByRole("button", { name: "Back", exact: true }).click();

const pages = [
  { where: "an announcement", name: "news.pdf", open: async (page: Page) => {
    await page.getByRole("button", { name: /Announcements.*1/ }).click();
    await page.getByRole("button", { name: /^Bulletin/ }).click();
  } },
  { where: "a post", name: "post.pdf", open: async (page: Page) => {
    await page.getByRole("button", { name: /^Forums/ }).click();
    await page.getByRole("button", { name: /Lab forum/ }).click();
    await page.getByRole("button", { name: /^Bulletin/ }).click();
  } },
];

const recordSystem = async (desktop: ElectronApplication) => {
  await desktop.evaluate(({ shell, BrowserWindow }) => {
    const seen: string[] = [];
    Reflect.set(globalThis, "fileRows", seen);
    const name = (path: string) => path.split(/[\\/]/).at(-1)!;
    shell.openExternal = async address => { seen.push("moodle " + new URL(address).pathname + new URL(address).search); };
    shell.openPath = async path => { seen.push("open " + name(path)); return ""; };
    shell.showItemInFolder = path => { seen.push("show " + name(path)); };
    BrowserWindow.getAllWindows()[0].webContents.startDrag = ({ file }) => { seen.push("drag " + name(file)); };
  });
  return () => desktop.evaluate(() => Reflect.get(globalThis, "fileRows") as string[]);
};

test("every course file says its date, size and type under its name, as on Mac", async ({
  page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeSchool();
  backendHandler.respond = fakeTeachingTerm;
  await openCourse(page);
  await page.getByRole("button", { name: /^Materials \d+$/ }).click();
  const described = (name: string) => page.getByRole("button", { name, exact: true });
  await expect(described("Handout")).toHaveAccessibleDescription("2024/03/05 · 1.5 MB · PDF");
  await expect(described("Source")).toHaveAccessibleDescription("512 bytes · TGZ");
  await expect(described("Readme")).toHaveAccessibleDescription("2024/03/05 · 0 KB");
  await expect(described("Log")).toHaveAccessibleDescription("01/02 · 2 KB · TXT");
  await expect(page.getByText("2024/03/05 · 1.5 MB · PDF")).toBeVisible();
  await back(page);
  for (const { name, open } of pages) {
    await open(page);
    await expect(described(name)).toHaveAccessibleDescription("2024/03/05 · 1.5 MB · PDF");
    while (await page.getByRole("dialog").getByRole("button", { name: "Back", exact: true }).count()) await back(page);
  }
});

for (const { where, name, open } of pages) {
  test(`a file on ${where} opens its discussion in Moodle, and once downloaded shows in its folder and drags out`, { tag: "@mouse-drag" }, async ({
    desktop, page, schoolHandler, backendHandler,
  }) => {
    schoolHandler.respond = fakeSchool();
    backendHandler.respond = fakeTeachingTerm;
    const system = await recordSystem(desktop);
    await openCourse(page);
    await open(page);
    const button = page.getByRole("button", { name, exact: true });
    const show = page.getByRole("menuitem", { name: "Show in folder" });
    await button.click({ button: "right" });
    await expect(show).toHaveCount(0);
    await page.getByRole("menuitem", { name: "Open in Moodle" }).click();
    await expect.poll(system).toEqual(["moodle /mod/forum/discuss.php?d=9"]);
    await button.click();
    await expect.poll(system).toContain("open " + name);
    await button.click({ button: "right" });
    await show.click();
    await expect.poll(system).toContain("show " + name);
    const bounds = (await button.boundingBox())!;
    await button.hover();
    await page.mouse.down();
    try {
      await page.mouse.move(bounds.x + bounds.width / 2 + 24, bounds.y + bounds.height / 2, { steps: 8 });
      await expect.poll(system).toContain("drag " + name);
    } finally { await page.mouse.up(); }
  });
}
