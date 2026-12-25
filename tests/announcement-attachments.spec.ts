import { openSettings, signOutInSettings } from "./fixtures/settings";
import { withDesktop } from "./fixtures/electron";
import { readFile, stat } from "node:fs/promises";
import { basename } from "node:path";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { signInToSchool } from "./fixtures/sign-in";
import { fakeTimetable } from "./fixtures/timetable";

test.use({ systemLanguages: ["en-US"] });

for (const cleanup of ["clear", "sign-out"]) {
  test(`announcement attachments support retry, offline access and ${cleanup} during transfer`, async ({
    desktopOptions, schoolHandler, backendHandler,
  }, testInfo) => {
    const payload = "Lab handout".padEnd(500_000, ".");
    let stall = true;
    let closed = 0;
    const roster = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
    const moodle = fakeAssignmentSchool();
    const attachments = ["lab.pdf", "setup.cmd", "slow.pdf"].map(filename => ({
      filename, fileurl: "https://moodle2.ntust.edu.tw/pluginfile.php/14/" + filename,
    }));
    schoolHandler.respond = (request, response) => {
      const url = new URL(request.url!, "http://localhost");
      if (url.pathname.startsWith("/webservice/pluginfile.php/")) {
        if (!stall) return response.end(payload);
        response.writeHead(200, { "Content-Length": 12 });
        response.write("par");
        response.on("close", () => { closed++; });
        return;
      }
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
    const online = schoolHandler.respond;
    await withDesktop(async desktop => {
      const page = await desktop.firstWindow();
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
      await article.getByRole("button", { name: "lab.pdf" }).click();
      await expect(article.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "25");
      await article.getByRole("button", { name: /Cancel.*lab.pdf/i }).click();
      await expect.poll(() => closed).toBe(1);
      await expect(article.getByRole("progressbar")).toHaveCount(0);
      stall = false;
      for (const [index, { filename }] of attachments.slice(0, 2).entries()) {
        await article.getByRole("button", { name: filename, exact: true }).click();
        await expect.poll(actions).toHaveLength(index + 1);
        const { action, path } = (await actions())[index];
        expect(action).toBe(index === 0 ? "open" : "show");
        expect(basename(path)).toBe(filename);
        expect(await readFile(path, "utf8")).toBe(payload);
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
      schoolHandler.respond = online;
      stall = true;
      await article.getByRole("button", { name: "slow.pdf" }).click();
      await expect(article.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "25");
      const settings = await openSettings(desktop, page, "other");
      const cache = settings.getByRole("region", { name: "Moodle materials" });
      await expect(cache.getByRole("status")).toHaveText(/^1(?:\.0)? MB$/);
      if (cleanup === "clear") {
        // The open announcement is read again once the data is cleared, and a read that answers is saved anew.
        schoolHandler.respond = request => request.socket.destroy();
        await cache.getByRole("button", { name: "Clear cache" }).click();
        await expect(cache.getByRole("status")).toHaveText(/^0 (?:B|bytes?)$/);
      } else {
        await signOutInSettings(desktop, page);
      }
      await expect.poll(() => closed).toBe(2);
      expect(await actions()).toHaveLength(3);
      for (const { path } of await actions()) {
        await expect.poll(() => stat(path).then(() => "present", error => error.code)).toBe("ENOENT");
      }
    }, testInfo, { ...desktopOptions, testKeystore: "available" });
    if (cleanup === "clear") {
      schoolHandler.respond = backendHandler.respond = request => request.destroy();
      await withDesktop(async desktop => {
        const page = await desktop.firstWindow();
        await expect(page.getByRole("navigation")).toBeVisible();
        const settings = await openSettings(desktop, page, "other");
        await expect(settings.getByRole("region", { name: "Moodle materials" }).getByRole("status")).toHaveText(/^0 (?:B|bytes?)$/);
      }, testInfo, { ...desktopOptions, testKeystore: "available" });
    }
  });
}
