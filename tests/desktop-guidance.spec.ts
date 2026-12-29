import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { fakeMoodleCourse } from "./fixtures/moodle-course";
import { expect, test } from "./fixtures/network";
import { fakeSchoolLogin } from "./fixtures/school-login";
import { signInToSchool } from "./fixtures/sign-in";
import { fakeEmptyTigerSync } from "./fixtures/tigersync";

test("every source locale supplies the five guidance strings with the expected arguments", async () => {
  const built = JSON.parse(await readFile("dist/main/localizations.json", "utf8"));
  const pending = JSON.parse(await readFile("scripts/pending-desktop-translations.json", "utf8"));
  const files = (await readdir("app-translation/source")).filter(file => file.endsWith(".json"));
  expect(files.length).toBeGreaterThanOrEqual(51);
  const formats = {
    information_system_no_results: [],
    information_system_no_results_hint: [],
    information_system_no_results_query: ["%1$s"],
    desktop_forum_reply_hint: ["%1$s"],
    desktop_show_in_folder: [],
  };
  for (const file of files) {
    const locale = file.slice(0, -5);
    const { shared } = JSON.parse(await readFile(join("app-translation/source", file), "utf8"));
    for (const [key, args] of Object.entries(formats)) {
      // Look at the source first so the build's English fallback cannot hide an omission.
      const value = shared[key] ?? pending[locale]?.[key];
      const context = `${locale}.${key}`;
      expect(value, context).toMatch(/\S/);
      expect(value.match(/%1\$s|%/g) ?? [], context).toEqual(args);
      expect(built[locale][key], context).toBe(value);
      if (locale !== "en" && locale !== "en-GB") expect(value, context).not.toBe(built.en[key]);
    }
  }
});

// A category with no entries exercises both forms of the Mac search view.
const directory = '<div id="service"><div id="service-1"><a href="https://courseselection.ntust.edu.tw/">Courses</a></div></div>';
const query = "C++ & SQL";

for (const copy of [
  {
    language: "en-US", more: "More", system: "Information System", resources: "Resources",
    empty: "No Results", hint: "Check the spelling or try a new search.", result: `No Results for “${query}”`,
    timetable: "Class table", forums: /^Forums/, moodle: "Open in Moodle", reveal: "Show in folder",
    reply: "Read discussions here. To reply, right-click a discussion and choose Open in Moodle.",
  },
  {
    language: "zh-TW", more: "更多", system: "校務系統", resources: "校園資訊",
    empty: "沒有結果", hint: "檢查拼字或嘗試新的搜尋項目。", result: `沒有「${query}」的結果`,
    timetable: "課表", forums: /^討論區/, moodle: "在 Moodle 開啟", reveal: "在資料夾中顯示",
    reply: "桌面版可閱讀討論串。若要回覆，請在討論串上按右鍵，選擇「在 Moodle 開啟」。",
  },
  {
    language: "de-DE", more: "Mehr", system: "Informationssystem", resources: "Ressourcen",
    empty: "Keine Ergebnisse", hint: "Prüfe die Schreibweise oder versuche eine neue Suche.",
    result: `Keine Ergebnisse für „${query}“`,
    timetable: "Stundenplan", forums: /^Foren/, moodle: "In Moodle öffnen", reveal: "Im Ordner anzeigen",
    reply: "Hier kannst du Diskussionen lesen. Klicke zum Antworten mit der rechten Maustaste auf eine Diskussion und wähle „In Moodle öffnen“.",
  },
]) {
  test.describe(copy.language, () => {
    async function capture(page: Page, name: string) {
      const dir = process.env.TIGERDUCK_GUIDANCE_EVIDENCE;
      if (dir) await page.screenshot({ path: join(dir, `${copy.language}-${name}.png`), animations: "disabled" });
    }

    test.use({
      systemLanguages: [copy.language],
      desktopOptions: async ({ desktopOptions }, use) => {
        await use({ ...desktopOptions, testKeystore: "available" });
      },
    });

    test("empty search results offer a localized hint and quote the exact query", async ({
      page, schoolHandler, backendHandler,
    }) => {
      schoolHandler.respond = fakeSchoolLogin({ portalPage: directory, englishPortalPage: directory });
      backendHandler.respond = fakeEmptyTigerSync();
      await expect(await signInToSchool(page)).toHaveCount(0);
      await expect.poll(() => page.evaluate(async () => (await window.tigerDuck.getSyncStatus()).device.registered)).toBe(true);
      await page.getByRole("navigation").getByRole("button", { name: copy.more, exact: true }).click();
      await page.getByRole("button", { name: copy.system, exact: true }).click();
      const main = page.getByRole("main");
      await expect(main.getByRole("listitem").filter({ hasText: "Courses" })).toBeVisible();
      await main.getByRole("button", { name: copy.resources, exact: true }).click();
      const status = main.getByRole("status").filter({ has: page.getByRole("heading") });
      await expect(status.getByRole("heading")).toHaveText(copy.empty);
      await expect(status.getByText(copy.hint, { exact: true })).toBeVisible();
      await capture(page, "empty");
      await main.getByRole("searchbox").fill(query);
      await expect(status.getByRole("heading")).toHaveText(copy.result);
      await expect(status.getByText(copy.hint, { exact: true })).toBeVisible();
      await capture(page, "query");
      const literal = '<測試> "$&" %1$s';
      await main.getByRole("searchbox").fill(literal);
      await expect(status.getByRole("heading")).toHaveText(copy.result.replace(query, () => literal));
    });

    test("the reply hint names the discussion action and downloaded attachments can be shown in their folder", async ({
      page, desktop, schoolHandler, backendHandler, schoolOrigin,
    }) => {
      const course = fakeMoodleCourse({ language: copy.language === "zh-TW" ? "zh" : "en" });
      schoolHandler.respond = (request, response) => {
        const url = new URL(request.url ?? "/", "http://localhost");
        if (url.pathname === "/webservice/pluginfile.php/3/notes.pdf") return response.end("Course notes");
        if (url.searchParams.get("wsfunction") === "mod_forum_get_discussion_posts") {
          return response.end(JSON.stringify({ posts: [{
            id: 1, subject: "Discussion 1", message: "Course notes",
            attachments: [{ filename: "notes.pdf", fileurl: "https://moodle2.ntust.edu.tw/webservice/pluginfile.php/3/notes.pdf" }],
          }] }));
        }
        return course.respond(request, response);
      };
      backendHandler.respond = fakeEmptyTigerSync({}, fakeTeachingTerm);
      await desktop.evaluate(({ shell }) => {
        const actions: string[] = [];
        Reflect.set(shell, "guidanceActions", actions);
        shell.openExternal = async url => { actions.push(url); };
        shell.openPath = async file => { actions.push(file); return ""; };
        shell.showItemInFolder = file => { actions.push("reveal " + file); };
      });
      const actions = () => desktop.evaluate(({ shell }) => Reflect.get(shell, "guidanceActions") as string[]);
      await signInToSchool(page);
      await expect.poll(() => page.evaluate(async () => (await window.tigerDuck.getSyncStatus()).device.registered)).toBe(true);
      await page.getByRole("navigation").getByRole("button", { name: copy.timetable, exact: true }).click();
      await page.getByRole("button", { name: /^Networks/ }).first().click();
      await page.getByRole("button", { name: copy.forums }).click();
      await page.getByRole("button", { name: /Lab forum/ }).click();
      const discussion = page.getByRole("button", { name: /^Discussion 1/ });
      await discussion.click({ button: "right" });
      const open = page.getByRole("menuitem", { name: copy.moodle, exact: true });
      await expect(open).toBeVisible();
      await expect(page.getByText(copy.reply, { exact: true })).toBeVisible();
      await capture(page, "discussion");
      await open.click();
      const url = `${schoolOrigin}/mod/forum/discuss.php?d=9`;
      await expect.poll(actions).toEqual([url]);

      await discussion.click();
      const file = page.getByRole("button", { name: "notes.pdf", exact: true });
      await file.click();
      await expect.poll(actions).toEqual([url, expect.stringMatching(/notes\.pdf$/)]);
      const downloaded = (await actions())[1];
      await file.click({ button: "right" });
      const reveal = page.getByRole("menuitem", { name: copy.reveal, exact: true });
      await expect(reveal).toBeVisible();
      await capture(page, "folder");
      await reveal.click();
      await expect.poll(actions).toEqual([url, downloaded, "reveal " + downloaded]);
    });
  });
}
