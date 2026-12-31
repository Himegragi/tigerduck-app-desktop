import type { RequestListener } from "node:http";
import { createHash } from "node:crypto";
import { glob, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { ElectronApplication, Page } from "@playwright/test";
import { desktopProfilePath } from "./fixtures/electron";
import { fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { fakeMoodleCourse } from "./fixtures/moodle-course";
import { expect, test } from "./fixtures/network";
import { signInToSchool } from "./fixtures/sign-in";

test.use({ systemLanguages: ["en-US"] });

// Like Mac's `MoodleCredentialScrub.stripped` (School/Moodle/MoodleCredentialScrub.swift).

const moodle = "https://moodle2.ntust.edu.tw";
const file = (path: string) => `${moodle}/webservice/pluginfile.php/3/${path}`;

/** Each file as Moodle writes its address, and as the app is to keep it. */
const files = {
  "a.pdf": [file("a.pdf?Token=s1&forcedownload=1&%74oken=s2&%2574oken=s3&b=x%20y"), file("a.pdf?forcedownload=1&b=x%20y")],
  "b.pdf": [`${moodle}/tokenpluginfile.php/key/3/b.pdf`, `${moodle}/pluginfile.php/3/b.pdf`],
  "c.pdf": [
    "https://reader:secret@moodle2.ntust.edu.tw./webservice/pluginfile.php/3/wstoken/s4/c.pdf",
    "https://moodle2.ntust.edu.tw./webservice/pluginfile.php/3/c.pdf",
  ],
  "d.pdf": [
    "https://reader:secret@files.example.edu/d.pdf?token=theirs&wstoken=theirs",
    "https://files.example.edu/d.pdf?token=theirs&wstoken=theirs",
  ],
} as const;
const written = Object.fromEntries(Object.entries(files).map(([name, [from]]) => [name, from]));

/** A course with one folder of `addresses`, and the requests made for the files themselves. */
function school(addresses: Record<string, string>) {
  const course = fakeMoodleCourse();
  const state = { addresses, fileRequests: 0, holdFiles: false };
  const respond: RequestListener = (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    const asked = url.searchParams.get("wsfunction");
    if (url.pathname.startsWith("/webservice/pluginfile.php/")) {
      state.fileRequests += 1;
      request.resume();
      if (!state.holdFiles) response.writeHead(200, { "content-type": "application/pdf" }).end("bytes");
      return;
    }
    if (asked === "core_course_get_contents") return response.end(JSON.stringify([{ id: 1, name: "Week", modules: [
      { id: 2, instance: 2, name: "Handouts", modname: "folder", contents: Object.entries(state.addresses)
        .map(([filename, fileurl]) => ({ type: "file", filename, fileurl, mimetype: "application/pdf" })) },
      { id: 4, instance: 4, name: "Page", modname: "url",
        contents: [{ type: "url", fileurl: `${moodle}/mod/page/view.php?id=1&WSTOKEN=s5` }] },
    ] }]));
    if (asked === "mod_forum_get_discussion_posts") return response.end(JSON.stringify({ posts: [{ id: 1, subject: "Post",
      message: `<a href="${moodle}/tokenpluginfile.php/key/3/e.pdf">mine</a>` +
        `<a href="https://reader:secret@other.example/page?token=theirs">theirs</a><p>${moodle}/x?token=as-written</p>`,
      attachments: [{ filename: "a.pdf", url: state.addresses["a.pdf"], mimetype: "application/pdf" }] }] }));
    return course.respond(request, response);
  };
  return { respond, state };
}

async function openCourse(page: Page) {
  await signInToSchool(page);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  await expect(page.getByRole("dialog").getByRole("button", { name: /Materials \d/ })).toBeVisible();
}

const materials = (page: Page, saved: boolean) => page.evaluate(async (saved) => {
  const result = saved ? await window.tigerDuck.getSavedMoodlePage("materials", "1142", "CS200001")
    : await window.tigerDuck.getCourseMaterials("1142", "CS200001");
  const [folder, link] = (result.data as import("../src/shared/course-materials").CourseMaterialsPage).sections[0].materials;
  return { files: Object.fromEntries(folder.files!.map(({ name, url }) => [name, url])), link: link.url };
}, saved);

const kept = {
  files: Object.fromEntries(Object.entries(files).map(([name, [, to]]) => [name, to])),
  link: `${moodle}/mod/page/view.php?id=1`,
};

test("file addresses and links keep no Moodle credential, and another site keeps its own parameters", async ({
  page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = school(written).respond;
  backendHandler.respond = fakeTeachingTerm;
  await openCourse(page);
  expect(await materials(page, false)).toEqual(kept);
  const post = await page.evaluate(async () => (await window.tigerDuck.getDiscussionPosts(9)).data![0]);
  expect(post.parts!.flatMap(part => part.url ?? [])).toEqual(
    [`${moodle}/pluginfile.php/3/e.pdf`, "https://other.example/page?token=theirs"]);
  // An address written as text is left as written.
  expect(post.body).toContain(`${moodle}/x?token=as-written`);
  expect(post.attachments!.map(attachment => attachment.url)).toEqual([files["a.pdf"][1]]);
});

/** What a version that took only `token` and `wstoken` out, spelled exactly so, saved for `address`. */
function savedBefore(address: string) {
  const url = new URL(address);
  url.username = url.password = url.hash = "";
  url.searchParams.delete("token");
  url.searchParams.delete("wstoken");
  return url.href;
}
const folderOf = (address: string) => createHash("sha256").update(address).digest("hex").slice(0, 24);

const openedFiles = (desktop: ElectronApplication) => desktop.evaluate(({ shell }) => {
  const opened: string[] = [];
  Reflect.set(shell, "testOpened", opened);
  shell.openPath = async path => { opened.push(path); return ""; };
});
const opened = (desktop: ElectronApplication) =>
  desktop.evaluate(({ shell }) => Reflect.get(shell, "testOpened") as string[]);

const download = (page: Page, url: string, cancel = false) => page.evaluate(([url, cancel]) =>
  window.tigerDuck.openCourseFile("1142", "CS200001", url, cancel), [url, cancel] as const);
const isDownloaded = (page: Page, url: string) => page.evaluate(url =>
  window.tigerDuck.downloadedCourseFile("check", "1142", "CS200001", url), url);

test("a file saved under its former address is still downloaded, opened and cancelled", async ({
  desktop, page, schoolHandler, backendHandler,
}, testInfo) => {
  // Addresses with nothing to take out, so that the files are first saved where the app keeps them.
  const moodleSchool = school({ "a.pdf": file("a.pdf"), "b.pdf": file("b.pdf") });
  schoolHandler.respond = moodleSchool.respond;
  backendHandler.respond = fakeTeachingTerm;
  await openCourse(page);
  await materials(page, false);
  await openedFiles(desktop);
  await download(page, file("a.pdf"));
  await expect.poll(() => opened(desktop)).toHaveLength(1);

  // Then as an earlier version left them: the address it saved, and the file kept under that address.
  const former = savedBefore(files["a.pdf"][0]);
  const other = savedBefore(files["a.pdf"][0].replace("a.pdf", "b.pdf"));
  expect(former).toContain("Token=s1");
  const cache: string[] = [];
  for await (const path of glob("*/materials/*.json",
    { cwd: desktopProfilePath(testInfo, "feature-cache", "personal", "moodle") })) cache.push(path);
  const cachePath = desktopProfilePath(testInfo, "feature-cache", "personal", "moodle", cache[0]);
  const snapshot = (await readFile(cachePath, "utf8"))
    .replace(JSON.stringify(file("a.pdf")), JSON.stringify(former))
    .replace(JSON.stringify(file("b.pdf")), JSON.stringify(other));
  await writeFile(cachePath, snapshot);
  const [downloaded] = await opened(desktop);
  const kept = join(dirname(dirname(downloaded)), folderOf(former));
  await rename(dirname(downloaded), kept);

  // What that version wrote of the other parameters stays as it wrote them.
  const url = files["a.pdf"][1].replace("x%20y", "x+y");
  const otherUrl = url.replace("a.pdf", "b.pdf");
  expect((await materials(page, true)).files).toEqual({ "a.pdf": url, "b.pdf": otherUrl });
  expect(await isDownloaded(page, url)).toBe(true);
  await download(page, url);
  await expect.poll(() => opened(desktop)).toEqual([downloaded, join(kept, "a.pdf")]);
  expect(moodleSchool.state.fileRequests).toBe(1);

  moodleSchool.state.holdFiles = true;
  // Not awaited: it ends only with the download.
  await page.evaluate(url => { void window.tigerDuck.openCourseFile("1142", "CS200001", url); }, otherUrl);
  await expect.poll(() => page.evaluate(async () => (await window.tigerDuck.getCourseDownloads()).map(one => one.url)))
    .toEqual([otherUrl]);
  await download(page, otherUrl, true);
  await expect.poll(() => page.evaluate(() => window.tigerDuck.getCourseDownloads())).toEqual([]);

  // Read again, from the address Moodle writes, it is the same file.
  moodleSchool.state.addresses = { "a.pdf": files["a.pdf"][0] };
  expect((await materials(page, false)).files).toEqual({ "a.pdf": files["a.pdf"][1] });
  expect(await isDownloaded(page, files["a.pdf"][1])).toBe(true);
});

// Names as a teacher types them, and as they are to be shown and copied.
const credentialNames = [
  // Like Mac, full-width punctuation is part of a path, not the end of the address.
  [`${moodle}/pluginfile.php/1/作業（一）.pdf?token=synthetic-1`, `${moodle}/pluginfile.php/1/作業（一）.pdf`],
  [`${moodle}/pluginfile.php/1/一，二。三！四？五；六：「七」『八』.pdf?forcedownload=1&amp;Token=synthetic-2#page=2`,
    `${moodle}/pluginfile.php/1/一，二。三！四？五；六：「七」『八』.pdf?forcedownload=1#page=2`],
  [`${moodle}/pluginfile.php/1/章ver.final/notes.pdf?token=synthetic-3`, `${moodle}/pluginfile.php/1/章ver.final/notes.pdf`],
  // An address written without its scheme, or without its host.
  ["moodle2.ntust.edu.tw/pluginfile.php/1/hw.pdf?token=synthetic-4", "moodle2.ntust.edu.tw/pluginfile.php/1/hw.pdf"],
  ["講義MOODLE2.ntust.edu.tw./x?WsToken=synthetic-5&amp;lang=en請下載", "講義MOODLE2.ntust.edu.tw./x?lang=en請下載"],
  ["/webservice/pluginfile.php/1/hw.pdf?%74oken=synthetic-6，請看", "/webservice/pluginfile.php/1/hw.pdf，請看"],
  ["moodle2.ntust.edu.tw/webservice/pluginfile.php/%77stoken/synthetic-7/1/（二）.pdf",
    "moodle2.ntust.edu.tw/webservice/pluginfile.php/1/（二）.pdf"],
  [`${moodle}/tokenpluginfile.php/synthetic-key-8/1/（三）.pdf`, `${moodle}/pluginfile.php/1/（三）.pdf`],
  ["見 /%74okenPluginFile.php/synthetic-key-9/a.pdf、/WSTOKEN/synthetic-10，完", "見 /pluginfile.php/a.pdf、，完"],
  ["加上 ?%2574oken=synthetic-11 或 &amp;wstoken=synthetic-12。", "加上  或 。"],
  // Only the credential goes: what is written against it stays.
  [`${moodle}/x?token=synthetic-13請下載`, `${moodle}/x請下載`],
  [`（${moodle}/x?token=synthetic-14），(${moodle}/y?token=synthetic-15).`, `（${moodle}/x），(${moodle}/y).`],
  // Written against the host, full-width punctuation does not make it another site's.
  [`${moodle}。說明?token=synthetic-27`, `${moodle}。說明`],
  [`【${moodle}】/x?token=synthetic-32`, `【${moodle}】/x`],
  // Browsers read these full-width characters as part of Moodle's host.
  ["https://moodle２.ntust.edu．tw/x?token=synthetic-34", "https://moodle２.ntust.edu．tw/x"],
  // An address that cannot be read may be Moodle's.
  [`${moodle}%/x?token=synthetic-33`, `${moodle}%/x`],
  // Several addresses, of Moodle and of others, with nothing but punctuation between them.
  [`${moodle}/a?token=synthetic-16，${moodle}/b?wstoken=synthetic-17。moodle2.ntust.edu.tw/c?x=1&amp;token=synthetic-18`,
    `${moodle}/a，${moodle}/b。moodle2.ntust.edu.tw/c?x=1`],
  [`https://forms.example/f?token=public、${moodle}/x?token=synthetic-19`, `https://forms.example/f?token=public、${moodle}/x`],
  [`https://forms.example/f,${moodle}/x?token=synthetic-20`, `https://forms.example/f,${moodle}/x`],
  // Like Mac, another site keeps its token only in an address with a scheme, and not against one of Moodle's.
  [`${moodle}/x?token=synthetic-21，forms.example/y?token=public，https://forms.example/z?wstoken=public`,
    `${moodle}/x，forms.example/y，https://forms.example/z`],
  ["forms.example/f?token=public", "forms.example/f"],
  [`${moodle}/x?u=講義https://forms.example/b&amp;token=synthetic-28`, `${moodle}/x?u=講義https://forms.example/b`],
  [`${moodle}/x?token=synthetic-29 https://forms.example/z?wstoken=public`, `${moodle}/x https://forms.example/z?wstoken=public`],
  // A scheme starts another address after anything but a delimiter of the one before it.
  [`https://forms.example/f，PDF:${moodle}/x?token=synthetic-30`, `https://forms.example/f，PDF:${moodle}/x`],
  [`https://forms.example/f。1.${moodle}/x?token=synthetic-31`, `https://forms.example/f。1.${moodle}/x`],
  [`https://forms.example/f?token=public，講義${moodle}/x?token=synthetic-22`,
    `https://forms.example/f?token=public，講義${moodle}/x`],
  [`【https://forms.example/f】${moodle}/x?wstoken=synthetic-23`, `【https://forms.example/f】${moodle}/x`],
  [`https://forms.example/f（見${moodle}/tokenpluginfile.php/synthetic-key-24/1/a.pdf）`,
    `https://forms.example/f（見${moodle}/pluginfile.php/1/a.pdf）`],
  // Like Mac, an address keeps no user information, wherever in it one is written.
  ["https://reader:synthetic@password@files.example.edu/x?token=public", "https://files.example.edu/x?token=public"],
  [`https://one:synthetic-pw@other.example/r?next=https://two:synthetic-pw@moodle2.ntust.edu.tw/x`,
    `https://other.example/r?next=https://moodle2.ntust.edu.tw/x`],
  ["https://佐々木:synthetic～【pw】１@files.example.edu/x", "https://files.example.edu/x"],
  // Moodle escapes a name as it sends it, so one typed with entities still holds them here.
  [`${moodle}/x?token=synthetic-25&amp;amp;id=1&amp;amp;wstoken=synthetic-26`, `${moodle}/x?id=1`],
] as const;

/** Names with nothing of Moodle's to take out, which are to stay as written. */
const untouchedNames = [
  "https://notmoodle2.ntust.edu.tw/（一）?token=public",
  "https://moodle2.ntust.edu.tw.example.edu/wstoken/public/x?token=public",
  "https://example.edu/go?to=https://moodle2.ntust.edu.tw/x&token=public",
  ...["/", "?", "&", "#"].map(delimiter => `https://example.edu/go${delimiter}https://moodle2.ntust.edu.tw/x&token=public`),
  `${moodle}/pluginfile.php/1/作業（一）.pdf?id=1&tokens=3&mytoken=4&b=a%20b#token，完。`,
  "沒有網址：token=abc、「wstoken」（tokenpluginfile.php）、/wstoken/。",
  `${moodle}，聯絡a@b.tw`,
];

test("material names written as text show and copy no Moodle credential and are otherwise unchanged", { tag: "@clipboard" }, async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  const written = [...credentialNames.map(([name]) => name), ...untouchedNames.map(name => name.replaceAll("&", "&amp;"))];
  const shown = [...credentialNames.map(([, name]) => name), ...untouchedNames];
  const course = fakeMoodleCourse();
  schoolHandler.respond = (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.searchParams.get("wsfunction") !== "core_course_get_contents") return course.respond(request, response);
    response.end(JSON.stringify([{ id: 1, name: "Week", modules: written.map((name, index) => (
      { id: index + 2, instance: index + 2, name, modname: "url",
        contents: [{ type: "url", fileurl: "https://example.edu/" }] })) }]));
  };
  backendHandler.respond = fakeTeachingTerm;
  await openCourse(page);
  await page.getByRole("button", { name: /Materials \d/ }).click();
  const names = page.getByRole("dialog", { name: "Materials" }).locator(".course-material-list button");
  await expect(names).toHaveCount(written.length);
  // Exactly, where the screen's own matching would fold spaces.
  expect(await names.evaluateAll(buttons => buttons.map(button => button.textContent))).toEqual(shown);
  const previousClipboard = await desktop.evaluate(({ clipboard }) => clipboard.readText());
  const copied: string[] = [];
  try {
    await page.bringToFront();
    for (const name of await names.all()) {
      await desktop.evaluate(({ clipboard }) => clipboard.clear());
      await name.evaluate(element => window.getSelection()!.selectAllChildren(element));
      await page.keyboard.press("Control+c");
      await expect.poll(() => desktop.evaluate(({ clipboard }) => clipboard.readText())).not.toBe("");
      copied.push(await desktop.evaluate(({ clipboard }) => clipboard.readText()));
    }
  } finally {
    await desktop.evaluate(({ clipboard }, text) => clipboard.writeText(text), previousClipboard);
  }
  // Chromium collapses a run of spaces in what it copies.
  expect(copied).toEqual(shown.map(name => name.replace(/ {2,}/g, " ")));
});
