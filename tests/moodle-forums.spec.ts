import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { fakeMoodleCourse } from "./fixtures/moodle-course";
import { expect, test } from "./fixtures/network";
import { signInToSchool } from "./fixtures/sign-in";
import { fakeTimetable } from "./fixtures/timetable";

test.use({ systemLanguages: ["en-US"] });

test("course forums summarize discussions and unread posts and support back navigation", async ({
  desktop, page, schoolOrigin, schoolHandler, backendHandler,
}) => {
  const roster = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
  const moodle = fakeAssignmentSchool();
  let viewed = false;
  let viewAttempts = 0;
  let newReply = false;
  let finishPosts: (() => void) | undefined;
  let delayPosts = true;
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
        { id: 2, course: 3, type: "general", name: "Labs", numdiscussions: 2, unreadpostscount: viewed ? 0 : 3 },
        { id: 3, course: 3, type: "general", name: "Questions", numdiscussions: single ? 0 : 1 },
        { id: 4, course: 3, type: "general", name: "Empty forum", numdiscussions: 0 },
      ]));
    }
    if (operation === "mod_forum_get_forum_discussions" && fields.get("forumid") === "2") {
      return response.end(JSON.stringify({ discussions: [
        { discussion: 11, name: "Lab rules", message: "Bring a notebook", userfullname: "B123@Professor Lin", pinned: true, numunread: viewed ? 0 : 3, numreplies: replies },
        { discussion: 12, name: "Week one", pinned: false, numunread: 0, numreplies: 0 },
      ] }));
    }
    if (fields.get("discussionid") === "11") {
      if (operation === "mod_forum_get_discussion_posts" && delayPosts) await new Promise<void>(resolve => { finishPosts = resolve; });
      if (operation === "mod_forum_get_discussion_posts") return response.end(JSON.stringify({ posts: [
        ...(newReply ? [{ id: 24, parentid: 17, subject: "Fresh reply" }] : []),
        { id: 17, subject: "Root post", message: "<p>Lab instructions</p>" },
        { id: 21, parentid: 17, subject: "First reply", message: "A question" },
        { id: 22, parentid: 17, subject: "Sibling reply" },
        { id: 23, parentid: 21, subject: "Nested reply", author: { fullname: "Professor Lin" }, message: "An answer" },
      ] }));
      if (operation === "mod_forum_view_forum_discussion") {
        if (++viewAttempts === 1) return response.end(JSON.stringify({ status: false }));
        viewed = true;
        return response.end(JSON.stringify({ status: true }));
      }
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
  await search.fill("  PROFESSOR lin  ");
  await expect(dialog.getByRole("listitem")).toHaveText([/Lab rules/]);
  await search.fill("B123");
  await expect(dialog.getByRole("listitem")).toHaveCount(0);
  await expect(dialog.getByRole("status")).toHaveText("No matches");
  await search.fill("notebook");
  await expect(dialog.getByRole("status")).toHaveCount(0);
  await expect(dialog.getByRole("listitem")).toHaveCount(1);
  await expect(pinned).toBeVisible();
  await search.clear();
  await expect(dialog.getByRole("listitem")).toHaveCount(2);
  await expect(pinned).toBeVisible();
  await desktop.evaluate(({ shell }) => {
    shell.openExternal = async url => { Reflect.set(shell, "testOpenedUrl", url); };
  });
  await search.fill("week");
  await dialog.getByText("Week one", { exact: true }).click({ button: "right" });
  await dialog.getByRole("menuitem", { name: "Open in Moodle" }).click({ timeout: 3000 });
  await expect.poll(() => desktop.evaluate(({ shell }) => Reflect.get(shell, "testOpenedUrl")))
    .toBe(`${schoolOrigin}/mod/forum/discuss.php?d=12`);
  await expect(dialog.getByText("Read discussions here. To reply, right-click a discussion and choose Open in Moodle.")).toBeVisible();
  await search.clear();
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
  await singleEntry.click();
  await search.fill("notebook");
  await pinned.getByRole("button", { name: /Lab rules/ }).click();
  await expect.poll(() => !!finishPosts).toBe(true);
  replies = 9;
  await page.keyboard.press("Escape");
  delayPosts = false;
  finishPosts!();
  await expect(pinned.getByRole("button")).toBeFocused();
  await expect(pinned).toContainText("Reply 9");
  replies = 10;
  await page.keyboard.press("Control+r");
  await expect(pinned).toContainText("Reply 10");
  expect(viewAttempts).toBe(0);
  await expect(pinned).toContainText("Unread");
  await pinned.getByRole("button", { name: /Lab rules/ }).click();
  const thread = page.getByRole("dialog", { name: "Lab rules" });
  const root = thread.getByRole("list").first().getByRole("listitem").filter({ has: page.getByText("Root post", { exact: true }) });
  const children = root.locator(":scope > ul > li");
  await expect(children).toHaveCount(2);
  await expect(children.first()).toContainText("First reply");
  await expect(children.first().getByRole("listitem")).toContainText("Nested reply");
  await expect(children.first().getByRole("listitem")).toContainText("Professor Lin");
  await expect(children.first().getByRole("listitem")).toContainText("An answer");
  await expect(children.last()).toContainText("Sibling reply");
  await expect.poll(() => viewAttempts).toBe(1);
  await page.keyboard.press("Control+r");
  await expect.poll(() => viewed).toBe(true);
  viewed = false;
  newReply = true;
  await page.keyboard.press("Control+r");
  await expect(thread.getByText("Fresh reply")).toBeVisible();
  await expect.poll(() => viewed).toBe(true);
  expect(viewAttempts).toBe(3);
  await page.keyboard.press("Escape");
  await expect(pinned.getByRole("button")).toBeFocused();
  await expect(pinned).not.toContainText("Unread");
  await dialog.getByRole("button", { name: "Back" }).click();
  await expect(page.getByRole("button", { name: "Forums 2", exact: true })).toBeFocused();
});

test("a thread that cannot load still shows the post that opened it, as Mac does", async ({
  page, schoolHandler, backendHandler,
}) => {
  const course = fakeMoodleCourse();
  let posts: "lost" | "held" | "answered" = "lost";
  let release: (() => void) | undefined;
  schoolHandler.respond = async (request, response) => {
    const operation = new URL(request.url ?? "/", "http://localhost").searchParams.get("wsfunction");
    if (operation === "mod_forum_get_forum_discussions") {
      return response.end(JSON.stringify({ discussions: [["one", 2], ["two", 0], ["three", 3]].map(([name, replies], index) => ({
        discussion: 9 + index, name: `Week ${name}`, userfullname: "B123@Professor Lin",
        message: "<p>Bring a notebook.</p><p>Room 201.</p>", numreplies: replies })) }));
    }
    if (operation === "mod_forum_get_discussion_posts") {
      if (posts === "lost") return response.destroy();
      if (posts === "held") await new Promise<void>(resolve => { release = resolve; });
    }
    return course.respond(request, response);
  };
  backendHandler.respond = fakeTeachingTerm;
  await signInToSchool(page);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  await page.getByRole("button", { name: /^Forums/ }).click();
  await page.getByRole("button", { name: /Lab forum/ }).click();
  const rows = page.getByRole("dialog", { name: "Lab forum" });
  await rows.getByRole("button", { name: /Week one/ }).click();
  const thread = page.getByRole("dialog", { name: "Week one" });
  await expect(thread.getByRole("listitem")).toHaveText(/^Week oneProfessor LinBring a notebook\.\s*Room 201\.$/);
  await expect(thread.getByRole("alert")).toHaveText("Unable to connect. Please check your network connection.");
  await expect(thread.getByRole("progressbar")).toHaveCount(0);

  posts = "answered";
  await thread.getByRole("button", { name: "Retry" }).click();
  await expect(thread.getByText("Reply body 1")).toBeVisible();
  await expect(thread.getByText("Bring a notebook.")).toHaveCount(0);
  await expect(thread.getByRole("alert")).toHaveCount(0);

  // Replies still on their way get the progress under the opening post; a post with none does not.
  for (const [name, replies] of [["Week three", 3], ["Week two", 0]] as const) {
    await thread.or(page.getByRole("dialog", { name: "Week three" })).getByRole("button", { name: "Back" }).click();
    release = undefined;
    posts = "held";
    await rows.getByRole("button", { name: new RegExp(name) }).click();
    const waiting = page.getByRole("dialog", { name });
    await expect.poll(() => !!release).toBe(true);
    await expect(waiting.getByRole("listitem")).toContainText("Bring a notebook.");
    await expect(waiting.getByRole("progressbar", { name })).toHaveCount(replies ? 1 : 0);
    posts = "answered";
    release!();
    await expect(waiting.getByText("Reply body 1")).toBeVisible();
  }
});
