import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { signInToSchool } from "./fixtures/sign-in";
import { fakeTimetable } from "./fixtures/timetable";

test.use({ systemLanguages: ["en-US"] });

test("announcement attachments open offline and scripts are revealed", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  const roster = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
  const moodle = fakeAssignmentSchool();
  const attachments = ["lab.pdf", "setup.cmd"].map(filename => ({
    filename, fileurl: "https://moodle2.ntust.edu.tw/webservice/pluginfile.php/14/" + filename,
  }));
  schoolHandler.respond = (request, response) => {
    const url = new URL(request.url!, "http://localhost");
    if (url.pathname.startsWith("/webservice/pluginfile.php/")) return response.end("Lab handout");
    switch (url.searchParams.get("wsfunction")) {
      case "mod_forum_get_forums_by_courses":
        return response.end(JSON.stringify([{ id: 8, course: 3, type: "news", numdiscussions: 1 }]));
      case "mod_forum_get_forum_discussions":
        return response.end(JSON.stringify({ discussions: [{ discussion: 14, name: "Lab", message: "See attachments", attachments }] }));
      default:
        return url.pathname.startsWith("/webservice/") ? moodle(request, response) : roster(request, response);
    }
  };
  backendHandler.respond = fakeTeachingTerm;
  await desktop.evaluate(({ shell }) => {
    const actions: { action: string; path: string }[] = [];
    Reflect.set(shell, "attachmentActions", actions);
    shell.openPath = async path => { actions.push({ action: "open", path }); return ""; };
    shell.showItemInFolder = path => { actions.push({ action: "show", path }); };
  });
  const actions = () => desktop.evaluate(({ shell }) =>
    Reflect.get(shell, "attachmentActions") as { action: string; path: string }[]);
  await signInToSchool(page);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  const openArticle = async () => {
    await page.getByRole("button", { name: /Announcements.*1/ }).click();
    await page.getByRole("button", { name: /Lab/ }).click();
  };
  await openArticle();
  const article = page.getByRole("article");
  for (const [index, { filename }] of attachments.entries()) {
    await article.getByRole("button", { name: filename, exact: true }).click();
    await expect.poll(actions).toHaveLength(index + 1);
    const { action, path } = (await actions())[index];
    expect(action).toBe(index === 0 ? "open" : "show");
    expect(basename(path)).toBe(filename);
    expect(await readFile(path, "utf8")).toBe("Lab handout");
  }
  schoolHandler.respond = request => request.socket.destroy();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  await openArticle();
  await article.getByRole("button", { name: "lab.pdf" }).click();
  await expect.poll(actions).toHaveLength(3);
  expect((await actions())[2]).toEqual((await actions())[0]);
});
