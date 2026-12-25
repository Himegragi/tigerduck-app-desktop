import type { RequestListener } from "node:http";
import { glob, readFile, writeFile } from "node:fs/promises";
import type { ElectronApplication, Page } from "@playwright/test";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { desktopProfilePath, withDesktop } from "./fixtures/electron";
import { fakeMoodleCourse } from "./fixtures/moodle-course";
import { expect, test } from "./fixtures/network";
import { signInToSchool } from "./fixtures/sign-in";
import { fakeTimetable } from "./fixtures/timetable";

const moodle = "https://moodle2.ntust.edu.tw";

/** A course whose two announcements link to Moodle with credentials written into the links. */
function announcementSchool(): RequestListener {
  const roster = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
  const school = fakeAssignmentSchool();
  const insecure = moodle.replace(/^https:/, "http:");
  return (request, response) => {
    if (request.url?.includes("mod_forum_get_forums_by_courses"))
      return response.end(JSON.stringify([{ id: 8, course: 3, type: "news", numdiscussions: 2 }]));
    if (request.url?.includes("mod_forum_get_forum_discussions"))
      return response.end(JSON.stringify({ discussions: [
        { discussion: 14, name: "Lab", userfullname: "B11015001@Teacher Wang", message:
          `<p><a href="${insecure}/mod/page/view.php?id=1&amp;token=first&amp;wstoken=second">Plain notes</a></p>` +
          `<p><a href="${moodle}/mod/page/view.php?wstoken=third&amp;id=2&amp;token=fourth">Secure notes</a></p>` +
          `<p><a href="${insecure}/mod/page/view.php?id=3&amp;token=fifth"></a></p>` },
        { discussion: 16, name: "Office hours", userfullname: "", message: "Friday" },
      ] }));
    return request.url?.startsWith("/webservice/") ? school(request, response) : roster(request, response);
  };
}

const openNews = async (page: Page) => {
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  await page.getByRole("button", { name: /Announcements.*2/ }).click();
};

/** The author and the links of both announcements, as they show and as they open. */
async function expectClean(desktop: ElectronApplication, page: Page) {
  const insecure = moodle.replace(/^https:/, "http:");
  const panel = page.getByRole("dialog");
  await desktop.evaluate(({ shell }) => {
    shell.openExternal = async url => { Reflect.set(shell, "testOpenedUrl", url); };
  });
  await expect(panel.getByRole("button", { name: /Lab/ }).locator("small")).toHaveText("Teacher Wang");
  await expect(panel.getByRole("button", { name: /Office hours/ }).locator("small")).toHaveCount(0);
  await panel.getByRole("button", { name: /Lab/ }).click();
  const article = panel.getByRole("article");
  await expect(article.locator(":scope > p").first()).toHaveText("Teacher Wang");
  await expect(article).not.toContainText(/token/);
  for (const [name, url] of [
    ["Plain notes", `${insecure}/mod/page/view.php?id=1`],
    ["Secure notes", `${moodle}/mod/page/view.php?id=2`],
    [`${insecure}/mod/page/view.php?id=3`, `${insecure}/mod/page/view.php?id=3`],
  ]) {
    await article.getByRole("link", { name }).click();
    await expect.poll(() => desktop.evaluate(({ shell }) => Reflect.get(shell, "testOpenedUrl"))).toBe(url);
  }
  await page.keyboard.press("Escape");
  await panel.getByRole("button", { name: /Office hours/ }).click();
  await expect(article).toContainText("Friday");
  await expect(article.locator(":scope > p")).toHaveCount(1);
}

test("announcements name their authors as posts do and their links carry no Moodle token", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = announcementSchool();
  backendHandler.respond = fakeTeachingTerm;
  await signInToSchool(page);
  await openNews(page);
  await expectClean(desktop, page);
});

test("an announcement copy saved by an earlier version opens with the same names and links", async ({
  desktopOptions, schoolHandler, backendHandler,
}, info) => {
  schoolHandler.respond = announcementSchool();
  backendHandler.respond = fakeTeachingTerm;
  const options = { ...desktopOptions, testKeystore: "available" as const };
  const insecure = moodle.replace(/^https:/, "http:");
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await signInToSchool(page);
    await openNews(page);
    await expect(page.getByRole("button", { name: /Office hours/ })).toBeVisible();
  }, info, options);
  const files = [];
  for await (const file of glob("feature-cache/personal/moodle/*/news/*.json", { cwd: desktopProfilePath(info) })) files.push(file);
  expect(files).toHaveLength(1);
  const file = desktopProfilePath(info, files[0]);
  // What an earlier version saved: the full name, and each link as Moodle wrote it.
  const saved = JSON.parse(await readFile(file, "utf8"));
  const lab = saved.data.find((row: { id: number }) => row.id === 14);
  lab.author = "B11015001@Teacher Wang";
  lab.parts = [
    { text: "Plain notes", url: `${insecure}/mod/page/view.php?id=1&token=first&wstoken=second` },
    { text: "Secure notes", url: `${moodle}/mod/page/view.php?wstoken=third&id=2&token=fourth` },
    { text: `${insecure}/mod/page/view.php?id=3&token=fifth`, url: `${insecure}/mod/page/view.php?id=3&token=fifth` },
  ];
  await writeFile(file, JSON.stringify(saved));
  // Moodle is out of reach, so only the saved copy can answer.
  schoolHandler.respond = request => request.destroy();
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await openNews(page);
    await expectClean(desktop, page);
  }, info, options);
});

test("a discussion list and a thread saved by an earlier version open without the Moodle token", async ({
  desktopOptions, schoolHandler, backendHandler,
}, info) => {
  schoolHandler.respond = fakeMoodleCourse().respond;
  backendHandler.respond = fakeTeachingTerm;
  const options = { ...desktopOptions, testKeystore: "available" as const };
  const insecure = moodle.replace(/^https:/, "http:");
  const link = { text: "Old notes", url: `${insecure}/mod/page/view.php?id=4&token=sixth&wstoken=seventh` };
  const clean = `${insecure}/mod/page/view.php?id=4`;
  const openForum = async (page: Page) => {
    await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
    await page.getByRole("button", { name: /^Networks/ }).first().click();
    const panel = page.getByRole("dialog");
    await panel.getByRole("button", { name: /Forums 2/ }).click();
    await panel.getByRole("button", { name: /Lab forum/ }).click();
    return panel;
  };
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await signInToSchool(page);
    const panel = await openForum(page);
    await panel.getByRole("button", { name: /Discussion 1/ }).click();
    await expect(panel).toContainText("Reply body 1");
  }, info, options);
  let forumId = 0;
  for (const name of ["discussions", "posts"]) {
    const files = [];
    for await (const file of glob(`feature-cache/personal/moodle/*/${name}/*.json`, { cwd: desktopProfilePath(info) })) files.push(file);
    expect(files).toHaveLength(1);
    const file = desktopProfilePath(info, files[0]);
    if (name === "discussions") forumId = Number(/(\d+)\.json$/.exec(file)![1]);
    const saved = JSON.parse(await readFile(file, "utf8"));
    for (const row of saved.data) row.parts = [link];
    await writeFile(file, JSON.stringify(saved));
  }
  schoolHandler.respond = request => request.destroy();
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    const panel = await openForum(page);
    const list = await page.evaluate(id => window.tigerDuck.getForumDiscussions(id), forumId);
    expect(list.data?.[0].parts).toEqual([{ text: "Old notes", url: clean }]);
    await panel.getByRole("button", { name: /Discussion 1/ }).click();
    await desktop.evaluate(({ shell }) => {
      shell.openExternal = async url => { Reflect.set(shell, "testOpenedUrl", url); };
    });
    await panel.getByRole("link", { name: "Old notes" }).first().click();
    await expect.poll(() => desktop.evaluate(({ shell }) => Reflect.get(shell, "testOpenedUrl"))).toBe(clean);
  }, info, options);
});
