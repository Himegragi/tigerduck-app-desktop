import { glob, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ElectronApplication, Page } from "@playwright/test";
import type { RequestListener } from "node:http";
import { desktopProfilePath, withDesktop } from "./fixtures/electron";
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
  const views: string[] = [];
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
    const id = fields.get("discussionid");
    if (id === "11" || id === "12") {
      if (operation === "mod_forum_view_forum_discussion") {
        views.push(id);
        if (views.length === 1) return response.end(JSON.stringify({ status: false }));
        if (id === "11") viewed = true;
        return response.end(JSON.stringify({ status: true }));
      }
      if (id === "12" && operation === "mod_forum_get_discussion_posts")
        return response.end(JSON.stringify({ posts: [{ id: 25, subject: "Week one", message: "First meeting" }] }));
      if (operation === "mod_forum_get_discussion_posts" && delayPosts) await new Promise<void>(resolve => { finishPosts = resolve; });
      if (operation === "mod_forum_get_discussion_posts") return response.end(JSON.stringify({ posts: [
        ...(newReply ? [{ id: 24, parentid: 17, subject: "Re: Root post", message: "A fresh answer" }] : []),
        { id: 17, subject: "Root post", message: "<p>Lab instructions</p>" },
        { id: 21, parentid: 17, subject: "First reply", message: "A question" },
        { id: 22, parentid: 17, subject: "Sibling reply", message: "Another view" },
        { id: 23, parentid: 21, subject: "Nested reply", author: { fullname: "Professor Lin" }, message: "An answer" },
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
  // Like Mac, returning to a list read within the last five minutes asks for nothing.
  await expect(pinned).toContainText("Reply 8");
  replies = 10;
  await page.keyboard.press("Control+r");
  await expect(pinned).toContainText("Reply 10");
  expect(views).toEqual([]);
  await expect(pinned).toContainText("Unread");
  await pinned.getByRole("button", { name: /Lab rules/ }).click();
  const thread = page.getByRole("dialog", { name: "Lab rules" });
  const root = thread.getByRole("list").first().getByRole("listitem").filter({ has: page.getByText("Root post", { exact: true }) });
  const children = root.locator(":scope > ul > li");
  await expect(children).toHaveCount(2);
  await expect(children.first()).toContainText("A question");
  await expect(children.first().getByRole("listitem")).toContainText("Professor Lin");
  await expect(children.first().getByRole("listitem")).toContainText("An answer");
  await expect(children.last()).toContainText("Another view");
  await expect.poll(() => views).toEqual(["11"]);
  // Even a rejected view is sent once per opening. Refreshing can reveal new replies.
  newReply = true;
  await page.keyboard.press("Control+r");
  await expect(thread.getByText("A fresh answer")).toBeVisible();
  await page.keyboard.press("Escape");
  // Returning from a thread restores focus on the next animation frame.
  await expect(pinned.getByRole("button")).toBeFocused();
  await expect(search).toHaveValue("notebook");
  await search.clear();
  await expect(search).toHaveValue("");
  await dialog.getByRole("button", { name: /Week one/ }).click();
  await expect(page.getByText("First meeting")).toBeVisible();
  await expect.poll(() => views).toContain("12");
  expect(views).toEqual(["11", "12"]);
  await page.keyboard.press("Escape");
  await expect(pinned).toContainText("Unread");
  await pinned.getByRole("button").click();
  await expect.poll(() => viewed).toBe(true);
  newReply = false;
  await page.keyboard.press("Control+r");
  await expect(thread.getByText("A fresh answer")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(pinned.getByRole("button")).toBeFocused();
  await expect(pinned).not.toContainText("Unread");
  await dialog.getByRole("button", { name: "Back" }).click();
  await expect(page.getByRole("button", { name: "Forums 2", exact: true })).toBeFocused();
  expect(views).toEqual(["11", "12", "11"]);
});

test("forum cards put pinned discussions first and search beyond the two-line preview", async ({
  page, schoolHandler, backendHandler,
}) => {
  const course = fakeMoodleCourse();
  const message = "Bring a notebook and a network cable. ".repeat(10) + "Meet in the courtyard.";
  const discussions = [
    { discussion: 13, name: "Study groups", message: "Find a partner for the next lab.", timemodified: 1704297600 },
    { discussion: 11, name: "Lab instructions", message: `<p>${message}</p>`, userfullname: "B123@Renée Lin",
      pinned: true, numunread: 2, numreplies: 7, created: 1704038400, timemodified: 1704124800,
      attachments: [{ filename: "guide.pdf", fileurl: "https://moodle2.ntust.edu.tw/webservice/pluginfile.php/14/guide.pdf" }] },
    { discussion: 12, name: "Office hours", userfullname: "陳老師", message: "Fridays in room 201.",
      numreplies: 1, created: 1704038400, timemodified: 1704384000 },
  ];
  schoolHandler.respond = (request, response) => {
    if (request.url?.includes("mod_forum_get_forum_discussions")) return response.end(JSON.stringify({ discussions }));
    return course.respond(request, response);
  };
  backendHandler.respond = fakeTeachingTerm;
  await signInToSchool(page);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  await page.getByRole("button", { name: /^Forums/ }).click();
  await page.getByRole("button", { name: /Lab forum/ }).click();
  const panel = page.getByRole("dialog", { name: "Lab forum" });
  const cards = panel.getByRole("listitem");
  await expect(cards).toHaveCount(3);
  await expect(cards).toHaveText([/Lab instructions/, /Office hours/, /Study groups/]);
  const lab = cards.first().getByRole("button");
  await expect(lab).toHaveAccessibleName(/Unread.*Pinned.*Lab instructions.*Attachments.*Renée Lin.*Reply 7/);
  await expect(lab.getByText("Renée Lin", { exact: true })).toBeVisible();
  await expect(lab.getByRole("time")).toHaveText("2024/01/02");
  await expect(cards.nth(1).getByRole("button")).toHaveAccessibleName(/陳老師.*Reply 1/);
  for (const card of [cards.nth(1), cards.last()])
    await expect(card.getByRole("button")).not.toHaveAccessibleName(/Attachments|Pinned|Unread/);
  await expect(cards.last().getByRole("button")).not.toHaveAccessibleName(/Reply/);
  const preview = lab.getByText(message, { exact: true });
  await expect(preview).toBeVisible();
  const lines = await preview.evaluate(element => element.clientHeight / parseFloat(getComputedStyle(element).lineHeight));
  expect(lines).toBeCloseTo(2, 1);
  const search = panel.getByRole("searchbox");
  await search.fill("  RENEE  ");
  await expect(cards).toHaveText([/Lab instructions/]);
  await search.fill("B123");
  await expect(cards).toHaveCount(0);
  await expect(panel.getByRole("status")).toHaveText("No matches");
  await search.fill("courtyard");
  await expect(cards).toHaveText([/Lab instructions/]);
  await lab.click();
  await expect(page.getByText("Reply body 1")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(search).toHaveValue("courtyard");
  await expect(lab).toBeFocused();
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

test("every post shows its date, links and attachments, and they open with the school token, as on Mac", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  const course = fakeMoodleCourse();
  const file = (name: string) => `https://moodle2.ntust.edu.tw/webservice/pluginfile.php/14/mod_forum/attachment/${name}`;
  // A link written over http: to Moodle's own host.
  const oldLink = '<a href="http://moodle2.ntust.edu.tw/mod/page/view.php?id=1&token=over-http">an old page</a>';
  // Noon UTC is 20:00 in Taipei.
  // The app goes by the year in Taipei, which changes 8 hours before the UTC one.
  const thisYear = new Date(Date.now() + 8 * 3600_000).getUTCFullYear();
  const opened = Date.UTC(thisYear, 0, 2, 12) / 1000;
  const answered = Date.UTC(2020, 11, 31, 17, 5) / 1000;
  const tokens: string[] = [];
  let postsLost = true;
  schoolHandler.respond = async (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname.startsWith("/webservice/pluginfile.php/")) {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      tokens.push(new URLSearchParams(Buffer.concat(chunks).toString()).get("token") ?? "");
      return response.writeHead(200, { "content-type": "application/pdf" }).end("%PDF " + url.pathname.split("/").pop());
    }
    const operation = url.searchParams.get("wsfunction");
    if (operation === "mod_forum_get_forum_discussions") {
      return response.end(JSON.stringify({ discussions: [{ discussion: 9, name: "Lab rules", userfullname: "Professor Lin",
        message: "<p>Bring a notebook.</p>", created: opened, numreplies: 1,
        attachments: [{ filename: "rules.pdf", fileurl: file("rules.pdf") + "?token=listed", mimetype: "application/pdf" }] }] }));
    }
    if (operation === "mod_forum_get_discussion_posts") {
      if (postsLost) return response.destroy();
      return response.end(JSON.stringify({ posts: [
        { id: 1, subject: "Lab rules", timecreated: opened, message: oldLink + '<p>Read <a href="' + file("guide.pdf") + '?token=in-body">the guide</a></p>' +
          '<script>window.injected = 1</script><img src="' + file("wiring%20plan.png") + '?token=in-body" onerror="window.injected = 1">',
          attachments: [{ filename: "rules.pdf", url: file("rules.pdf"), mimetype: "application/pdf" }] },
        { id: 2, parentid: 1, subject: "Re", timecreated: answered, message: "Here is mine",
          attachments: [{ filename: "answer.pdf", fileurl: file("answer.pdf"), mimetype: "application/pdf" }] },
        { id: 3, parentid: 1, subject: "Gone", message: "This post was removed", isdeleted: true,
          attachments: [{ filename: "removed.pdf", url: file("removed.pdf") }] },
      ] }));
    }
    return course.respond(request, response);
  };
  backendHandler.respond = fakeTeachingTerm;
  await desktop.evaluate(({ shell }) => {
    const opened: string[] = [];
    Reflect.set(shell, "testOpened", opened);
    shell.openExternal = async url => { opened.push(url); };
    shell.openPath = async path => { opened.push(path); return ""; };
  });
  const openedSoFar = () => desktop.evaluate(({ shell }) => Reflect.get(shell, "testOpened") as string[]);
  await signInToSchool(page);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  await page.getByRole("button", { name: /^Forums/ }).click();
  await page.getByRole("button", { name: /Lab forum/ }).click();
  await page.getByRole("dialog", { name: "Lab forum" }).getByRole("button", { name: /Lab rules/ }).click();
  const thread = page.getByRole("dialog", { name: "Lab rules" });

  // The opening post is there before its replies are, with its own date and attachment.
  await expect(thread.getByRole("alert")).toBeVisible();
  await expect(thread.getByRole("time")).toHaveText("01/02 20:00");
  await thread.getByRole("button", { name: "rules.pdf" }).click();
  await expect.poll(openedSoFar).toEqual([expect.stringMatching(/rules\.pdf$/)]);

  postsLost = false;
  await thread.getByRole("button", { name: "Retry" }).click();
  await expect(thread.getByText("Here is mine")).toBeVisible();
  await expect(thread.getByRole("time")).toHaveText(["01/02 20:00", "2021/01/01 01:05"]);
  await expect(thread.getByRole("button", { name: "removed.pdf" })).toHaveCount(0);
  await thread.getByRole("button", { name: "answer.pdf" }).click();
  await expect.poll(openedSoFar).toHaveLength(2);
  expect(await readFile((await openedSoFar())[1], "utf8")).toBe("%PDF answer.pdf");
  expect(tokens).toEqual(["fixture-webservice-token", "fixture-webservice-token"]);

  await thread.getByRole("link", { name: "the guide" }).click();
  await thread.getByRole("link", { name: "wiring plan.png" }).click();
  const site = "https://moodle2.ntust.edu.tw/pluginfile.php/14/mod_forum/attachment/";
  await expect.poll(async () => (await openedSoFar()).slice(2)).toEqual([site + "guide.pdf", site + "wiring%20plan.png"]);
  expect(await page.evaluate(() => Reflect.get(window, "injected"))).toBeUndefined();
  // Neither the thread the renderer gets nor what it draws holds a token.
  const posts = await page.evaluate(() => window.tigerDuck.getDiscussionPosts(9));
  expect(JSON.stringify(posts) + await page.content()).not.toMatch(/token=|fixture-webservice-token/);
});

// Like Mac (MoodleDiscussionView.swift:179-181, 204), a post names its author without the student ID, and
// only the post that opened the thread shows its subject.
test("replies name their authors without student IDs and leave out their subjects, as on Mac", async ({
  page, schoolHandler, backendHandler,
}) => {
  const course = fakeMoodleCourse();
  schoolHandler.respond = (request, response) => {
    if (request.url?.includes("wsfunction=mod_forum_get_discussion_posts")) {
      return response.end(JSON.stringify({ posts: [
        { id: 1, subject: "Opening subject", message: "Question", author: { fullname: "B10900001@Root Writer" } },
        { id: 2, parentid: 1, subject: "Re: reply subject", message: "Answer", author: { fullname: "Reply Person b10900002@" } },
        { id: 3, subject: "Stray subject", message: "Another", author: { fullname: "B10900003 @ Third Writer" } },
      ] }));
    }
    return course.respond(request, response);
  };
  backendHandler.respond = fakeTeachingTerm;
  await signInToSchool(page);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  for (const name of [/Forums 2/, /Lab forum/, /Discussion 1/]) await page.getByRole("dialog").getByRole("button", { name }).click();
  const thread = page.getByRole("dialog", { name: "Discussion 1" });
  await expect(thread.getByText("Answer", { exact: true })).toBeVisible();
  for (const author of ["Root Writer", "Reply Person", "Third Writer"]) {
    await expect(thread.getByText(author, { exact: true })).toBeVisible();
  }
  await expect(thread).not.toContainText("10900");
  await expect(thread.getByText("Opening subject", { exact: true })).toBeVisible();
  await expect(thread.getByText("Re: reply subject")).toHaveCount(0);
  await expect(thread.getByText("Stray subject")).toHaveCount(0);
});

test("threads saved before posts held dates and attachments still open", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  schoolHandler.respond = fakeMoodleCourse().respond;
  backendHandler.respond = fakeTeachingTerm;
  const options = { ...desktopOptions, testKeystore: "available" } as const;
  const openThread = async (page: Page) => {
    await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
    await page.getByRole("button", { name: /^Networks/ }).first().click();
    await page.getByRole("button", { name: /^Forums/ }).click();
    await page.getByRole("button", { name: /Lab forum/ }).click();
    await page.getByRole("dialog", { name: "Lab forum" }).getByRole("button", { name: /Discussion 1/ }).click();
    return page.getByRole("dialog", { name: "Discussion 1" });
  };
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await signInToSchool(page);
    await expect((await openThread(page)).getByText("Reply body 1")).toBeVisible();
  }, testInfo, options);

  // As the release before this one saved them.
  const moodle = desktopProfilePath(testInfo, "feature-cache", "personal", "moodle");
  let account = "";
  for await (const saved of glob("*/posts/9.json", { cwd: moodle })) account = join(moodle, saved, "..", "..");
  const lastUpdatedAt = new Date().toISOString();
  await writeFile(join(account, "posts", "9.json"), JSON.stringify({ lastUpdatedAt, data: [
    { id: 1, parentId: null, subject: "Saved post", author: "Professor Lin", body: "Saved body" },
  ] }));
  await writeFile(join(account, "discussions", "2.json"), JSON.stringify({ lastUpdatedAt, data: [
    { id: 9, title: "Discussion 1", preview: "Saved preview", pinned: false, unread: false, replies: 0 },
  ] }));

  schoolHandler.respond = request => request.destroy();
  await withDesktop(async desktop => {
    const thread = await openThread(await desktop.firstWindow());
    await expect(thread.getByText("Saved body")).toBeVisible();
    await expect(thread.getByRole("time")).toHaveCount(0);
  }, testInfo, options);
});

test("replies and discussions saved with student IDs show the names alone", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  schoolHandler.respond = fakeMoodleCourse().respond;
  backendHandler.respond = fakeTeachingTerm;
  const options = { ...desktopOptions, testKeystore: "available" } as const;
  const openForum = async (page: Page) => {
    await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
    await page.getByRole("button", { name: /^Networks/ }).first().click();
    await page.getByRole("button", { name: /^Forums/ }).click();
    await page.getByRole("button", { name: /Lab forum/ }).click();
    return page.getByRole("dialog");
  };
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await signInToSchool(page);
    const panel = await openForum(page);
    await panel.getByRole("button", { name: /Discussion 1/ }).click();
    await expect(panel.getByText("Reply body 1")).toBeVisible();
  }, testInfo, options);

  // As a release that kept Moodle's full name saved them.
  const moodle = desktopProfilePath(testInfo, "feature-cache", "personal", "moodle");
  let account = "";
  for await (const saved of glob("*/posts/9.json", { cwd: moodle })) account = join(moodle, saved, "..", "..");
  const lastUpdatedAt = new Date().toISOString();
  await writeFile(join(account, "posts", "9.json"), JSON.stringify({ lastUpdatedAt, data: [
    { id: 1, parentId: null, subject: "Saved post", author: "B00015101@Root Writer", body: "Saved body" },
  ] }));
  await writeFile(join(account, "discussions", "2.json"), JSON.stringify({ lastUpdatedAt, data: [
    { id: 9, title: "Discussion 1", preview: "Saved preview", author: "B00015102@List Writer", pinned: false,
      unread: false, replies: 0 },
    // No replies are saved for this one, so the list's own copy stands for the thread.
    { id: 10, title: "Discussion 2", preview: "Listed only", author: "B00015103@List Only", pinned: false,
      unread: false, replies: 0 },
  ] }));

  schoolHandler.respond = request => request.destroy();
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    const panel = await openForum(page);
    await panel.getByRole("button", { name: /Discussion 2/ }).click();
    await expect(panel).toContainText("List Only");
    await expect(panel).not.toContainText("B00015103");
    await page.keyboard.press("Escape");
    await panel.getByRole("button", { name: /Discussion 1/ }).click();
    await expect(panel.getByText("Saved body")).toBeVisible();
    await expect(panel).toContainText("Root Writer");
    await expect(panel).not.toContainText("B00015101");
  }, testInfo, options);
});

/** A thread with a link and a file on one post and a file on its reply. Each file is held until released. */
async function openThreadWithFiles({ desktop, page, schoolHandler, backendHandler }: {
  desktop: ElectronApplication; page: Page; schoolHandler: { respond: RequestListener }; backendHandler: { respond: RequestListener };
}) {
  const course = fakeMoodleCourse();
  const held: ((status?: number) => void)[] = [];
  const attachment = (filename: string) =>
    [{ filename, mimetype: "application/pdf", fileurl: "https://moodle2.ntust.edu.tw/webservice/pluginfile.php/14/" + filename }];
  schoolHandler.respond = (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname.startsWith("/webservice/pluginfile.php/")) {
      held.push((status = 200) => response.writeHead(status, { "content-type": "application/pdf" }).end("%PDF"));
      return;
    }
    if (url.searchParams.get("wsfunction") === "mod_forum_get_discussion_posts") {
      return response.end(JSON.stringify({ posts: [
        { id: 1, subject: "Opening post", message: '<a href="https://example.edu/guide">the guide</a>',
          attachments: attachment("rules.pdf") },
        { id: 2, parentid: 1, subject: "Re", message: "Here is mine", attachments: attachment("answer.pdf") },
      ] }));
    }
    return course.respond(request, response);
  };
  backendHandler.respond = fakeTeachingTerm;
  await desktop.evaluate(({ ipcMain, shell }) => {
    const seen = { opened: [] as string[], answered: 0 };
    Reflect.set(globalThis, "threadFiles", seen);
    shell.openExternal = async () => {};
    shell.openPath = async path => { seen.opened.push(path.split(/[\\/]/).at(-1)!); return ""; };
    const handlers = Reflect.get(ipcMain, "_invokeHandlers") as Map<string, (...args: unknown[]) => Promise<unknown>>;
    const open = handlers.get("timetable:open-course-file")!;
    handlers.set("timetable:open-course-file", async (...args) => {
      try { return await open(...args); } finally { seen.answered += 1; }
    });
  });
  await signInToSchool(page);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  await page.getByRole("button", { name: /^Forums/ }).click();
  await page.getByRole("button", { name: /Lab forum/ }).click();
  const reopen = () => page.getByRole("dialog", { name: "Lab forum" }).getByRole("button", { name: /Discussion 1/ }).click();
  await reopen();
  const thread = page.getByRole("dialog", { name: "Discussion 1" });
  await expect(thread.getByText("Here is mine")).toBeVisible();
  const system = () => desktop.evaluate(() => Reflect.get(globalThis, "threadFiles") as { opened: string[]; answered: number });
  return { thread, held, system, reopen };
}

test("following a link in a post during a download opens nothing afterwards, as on Mac", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  const { thread, held, system } = await openThreadWithFiles({ desktop, page, schoolHandler, backendHandler });
  await thread.getByRole("button", { name: "rules.pdf" }).click();
  await expect.poll(() => held.length).toBe(1);
  await thread.getByRole("link", { name: "the guide" }).click();
  held[0]();
  await expect.poll(async () => (await system()).answered).toBe(1);
  expect((await system()).opened).toEqual([]);
});

test("of two posts' attachments only the one clicked last opens", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  const { thread, held, system } = await openThreadWithFiles({ desktop, page, schoolHandler, backendHandler });
  await thread.getByRole("button", { name: "rules.pdf" }).click();
  await expect.poll(() => held.length).toBe(1);
  await thread.getByRole("button", { name: "answer.pdf" }).click();
  await expect.poll(() => held.length).toBe(2);
  held[0]();
  await expect.poll(async () => (await system()).answered).toBe(1);
  held[1]();
  await expect.poll(async () => (await system()).answered).toBe(2);
  expect((await system()).opened).toEqual(["answer.pdf"]);
});

test("a post attachment that failed to download still says so after the thread is left", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  const { thread, held, reopen } = await openThreadWithFiles({ desktop, page, schoolHandler, backendHandler });
  await thread.getByRole("button", { name: "answer.pdf" }).click();
  await expect.poll(() => held.length).toBe(1);
  held[0](500);
  const failure = thread.getByRole("alert");
  await expect(failure).toHaveText("Moodle returned an unexpected HTTP status: 500");
  await thread.getByRole("button", { name: "Back", exact: true }).click();
  await expect(failure).toHaveCount(0);
  await reopen();
  await expect(failure).toHaveText("Moodle returned an unexpected HTTP status: 500");
});
