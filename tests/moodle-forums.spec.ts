import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { signInToSchool } from "./fixtures/sign-in";
import { fakeTimetable } from "./fixtures/timetable";

test.use({ systemLanguages: ["en-US"] });

test("course forums summarize discussions and unread posts and support back navigation", async ({
  desktop, page, schoolOrigin, schoolHandler, backendHandler,
}) => {
  const roster = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
  const moodle = fakeAssignmentSchool();
  let single = false;
  let replies = 7;
  schoolHandler.respond = async (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    const operation = url.searchParams.get("wsfunction");
    if (!operation?.startsWith("mod_forum_")) {
      return url.pathname.startsWith("/webservice/") ? moodle(request, response) : roster(request, response);
    }
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const fields = new URLSearchParams(Buffer.concat(chunks).toString());
    if (fields.get("wstoken") !== "fixture-webservice-token") return response.writeHead(403).end();
    if (operation === "mod_forum_get_forums_by_courses" && fields.get("courseids[0]") === "3") {
      return response.end(JSON.stringify([
        { id: 1, course: 3, type: "news", name: "Announcements", numdiscussions: 8 },
        { id: 2, course: 3, type: "general", name: "Labs", numdiscussions: 2, unreadpostscount: 3 },
        { id: 3, course: 3, type: "general", name: "Questions", numdiscussions: single ? 0 : 1 },
        { id: 4, course: 3, type: "general", name: "Empty forum", numdiscussions: 0 },
      ]));
    }
    if (operation === "mod_forum_get_forum_discussions" && fields.get("forumid") === "2") {
      return response.end(JSON.stringify({ discussions: [
        { discussion: 11, name: "Lab rules", message: "Bring a notebook", pinned: true, numunread: 3, numreplies: replies },
        { discussion: 12, name: "Week one", pinned: false, numunread: 0, numreplies: 0 },
      ] }));
    }
    return response.writeHead(400).end();
  };
  backendHandler.respond = fakeTeachingTerm;
  await signInToSchool(page);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  const entry = page.getByRole("button", { name: /Forums.*3.*Unread/ });
  await entry.click({ timeout: 8000 });
  const labs = page.getByRole("button", { name: /Labs.*2.*Unread/ });
  await expect(page.getByRole("button", { name: "Questions 1" })).toBeVisible();
  await labs.click();
  const dialog = page.getByRole("dialog", { name: "Labs" });
  const pinned = dialog.getByRole("listitem").filter({ hasText: "Lab rules" });
  for (const label of ["Pinned", "Unread", "Reply 7"]) await expect(pinned).toContainText(label);
  await expect(dialog.getByRole("listitem").filter({ hasText: "Week one" })).not.toContainText(/Unread|Pinned/);
  const search = dialog.getByRole("searchbox", { name: "Search" });
  await search.fill("WEEK", { timeout: 5000 });
  await expect(dialog.getByRole("listitem")).toHaveCount(1);
  await expect(dialog.getByRole("listitem")).toContainText("Week one");
  await search.fill("notebook");
  await expect(dialog.getByRole("listitem")).toHaveCount(1);
  await expect(pinned).toBeVisible();
  await search.clear();
  await expect(dialog.getByRole("listitem")).toHaveCount(2);
  await expect(pinned).toBeVisible();
  await desktop.evaluate(({ shell }) => {
    shell.openExternal = async url => { Reflect.set(shell, "testOpenedUrl", url); };
  });
  await dialog.getByText("Week one", { exact: true }).click({ button: "right" });
  await dialog.getByRole("menuitem", { name: "Open in Moodle" }).click({ timeout: 3000 });
  await expect.poll(() => desktop.evaluate(({ shell }) => Reflect.get(shell, "testOpenedUrl")))
    .toBe(`${schoolOrigin}/mod/forum/discuss.php?d=12`);
  await expect(dialog.getByText("Read discussions here. To reply, right-click a discussion and choose Open in Moodle.")).toBeVisible();
  replies = 8;
  await page.keyboard.press("Control+r");
  await expect(pinned).toContainText("Reply 8");
  await dialog.getByRole("button", { name: "Back" }).click();
  await expect(labs).toBeFocused();
  single = true;
  await page.keyboard.press("Control+r");
  await expect(page.getByRole("button", { name: "Questions 1" })).toBeHidden();
  await page.keyboard.press("Escape");
  const singleEntry = page.getByRole("button", { name: /Forums.*2.*Unread/ });
  await expect(singleEntry).toBeFocused();
  await singleEntry.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(singleEntry).toBeFocused();
});
