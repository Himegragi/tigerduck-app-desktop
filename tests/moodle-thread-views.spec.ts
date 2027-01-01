import type { RequestListener } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import type { Page } from "@playwright/test";
import { fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { fakeMoodleCourse } from "./fixtures/moodle-course";
import { expect, test } from "./fixtures/network";
import { signInToSchool } from "./fixtures/sign-in";

test.use({ systemLanguages: ["en-US"] });

// Like Mac's `openThread` (Stores/Moodle/MoodleCourseForums.swift), a thread is marked read only once
// its own reading has succeeded with the page still on screen.

const view = "mod_forum_view_forum_discussion";
const posts = "mod_forum_get_discussion_posts";

/** A course with two forums, whose answers to one Moodle function a test can hold or fail. */
function forumSchool() {
  const course = fakeMoodleCourse();
  const asked: string[] = [];
  const held: (() => void)[] = [];
  const state = { hold: "", fail: "", unread: 1 };
  const respond: RequestListener = (request, response) => {
    const name = new URL(request.url ?? "/", "http://localhost").searchParams.get("wsfunction") ?? "";
    if (name) asked.push(name);
    const answer = () => {
      if (name && name === state.fail) return void response.end(JSON.stringify({ errorcode: "dmlreadexception" }));
      if (name === "mod_forum_get_forum_discussions") return void response.end(JSON.stringify({ discussions: [
        { discussion: 9, name: "Discussion 9", message: "Opening words", numunread: state.unread, numreplies: 1 }] }));
      course.respond(request, response);
    };
    if (name && name === state.hold) held.push(answer);
    else answer();
  };
  return {
    respond, state, course,
    count: (name: string) => asked.filter(item => item === name).length,
    release() {
      state.hold = "";
      for (const answer of held.splice(0)) answer();
    },
    holding: () => held.length,
  };
}

async function openForum(page: Page, forum: RegExp) {
  await signInToSchool(page);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  const panel = page.getByRole("dialog");
  await panel.getByRole("button", { name: /Forums 2/ }).click();
  await panel.getByRole("button", { name: forum }).click();
  return panel;
}

const discussion = (page: Page) => page.getByRole("dialog").getByRole("button", { name: /Discussion 9/ });
const back = (page: Page) => page.keyboard.press("Escape");

test("only the first successful read marks a thread after repeated load failures", async ({
  page, schoolHandler, backendHandler,
}) => {
  const school = forumSchool();
  schoolHandler.respond = school.respond;
  backendHandler.respond = fakeTeachingTerm;
  const panel = await openForum(page, /Lab forum/);
  school.state.fail = posts;
  await discussion(page).click();
  const retry = panel.getByRole("button", { name: "Retry" });
  for (const attempt of [1, 2]) {
    await expect.poll(() => school.count(posts)).toBe(attempt);
    await expect(panel.getByRole("alert")).toBeVisible();
    await expect(retry).toBeEnabled();
    expect(school.count(view)).toBe(0);
    if (attempt === 2) school.state.fail = "";
    await retry.click();
  }
  await expect(panel).toContainText("Reply body 1");
  await expect.poll(() => school.count(view)).toBe(1);
  school.course.state.revision++;
  await page.keyboard.press("Control+r");
  await expect(panel).toContainText("Reply body 2");
  await back(page);
  await expect(discussion(page)).not.toContainText("Unread");
  expect(school.count(posts)).toBe(4);
  expect(school.count(view)).toBe(1);
  await discussion(page).click();
  await expect.poll(() => school.count(view)).toBe(2);
  expect(school.count(posts)).toBe(5);
});

test("another forum opened while a thread's view is still being sent shows its discussions", async ({
  page, schoolHandler, backendHandler,
}) => {
  const school = forumSchool();
  schoolHandler.respond = school.respond;
  backendHandler.respond = fakeTeachingTerm;
  const panel = await openForum(page, /Lab forum/);
  school.state.hold = view;
  await discussion(page).click();
  await expect.poll(school.holding).toBe(1);
  await back(page);
  await expect(discussion(page)).toBeVisible();
  await back(page);
  await panel.getByRole("button", { name: /General 1/ }).click();
  await expect(panel.getByRole("progressbar")).toBeVisible();
  school.release();
  await expect(discussion(page)).toBeVisible();
});

test("the discussion list still loads when a view sent before a cache clear is answered after it", async ({
  page, schoolHandler, backendHandler,
}) => {
  const school = forumSchool();
  schoolHandler.respond = school.respond;
  backendHandler.respond = fakeTeachingTerm;
  const panel = await openForum(page, /Lab forum/);
  school.state.hold = view;
  await discussion(page).click();
  await expect.poll(school.holding).toBe(1);
  await page.evaluate(() => window.tigerDuck.clearMoodleCache());
  await expect(panel).toContainText("Reply body 1");
  await back(page);
  await expect(panel.getByRole("progressbar")).toBeVisible();
  school.release();
  await expect(discussion(page)).toBeVisible();
});

/** A thread opened and viewed once, then left for its list, with the next reading of it held or failed. */
async function reopenThread(page: Page, school: ReturnType<typeof forumSchool>, next: { hold?: string; fail?: string }) {
  // Listed as already read, as a thread is before the list hears of a new reply.
  school.state.unread = 0;
  const panel = await openForum(page, /Lab forum/);
  await discussion(page).click();
  await expect(panel).toContainText("Reply body 1");
  await expect.poll(() => school.count(view)).toBe(1);
  await back(page);
  await expect(discussion(page)).toBeVisible();
  // Long enough for the mark to be saved.
  await delay(1000);
  Object.assign(school.state, next);
  await discussion(page).click();
  return panel;
}

test("a thread opened again is not marked read before Moodle has answered for it", async ({
  page, schoolHandler, backendHandler,
}) => {
  const school = forumSchool();
  schoolHandler.respond = school.respond;
  backendHandler.respond = fakeTeachingTerm;
  const panel = await reopenThread(page, school, { hold: posts });
  await expect.poll(school.holding).toBe(1);
  await expect(panel).toContainText("Reply body 1");
  await delay(1000);
  expect(school.count(view)).toBe(1);
  school.release();
  await expect.poll(() => school.count(view)).toBe(2);
});

test("a thread opened again that cannot be read is not marked read", async ({ page, schoolHandler, backendHandler }) => {
  const school = forumSchool();
  schoolHandler.respond = school.respond;
  backendHandler.respond = fakeTeachingTerm;
  await reopenThread(page, school, { fail: posts });
  await expect.poll(() => school.count(posts)).toBe(2);
  await delay(1000);
  expect(school.count(view)).toBe(1);
});

test("a thread left before it has been read again is not marked read", async ({ page, schoolHandler, backendHandler }) => {
  const school = forumSchool();
  schoolHandler.respond = school.respond;
  backendHandler.respond = fakeTeachingTerm;
  await reopenThread(page, school, { hold: posts });
  await expect.poll(school.holding).toBe(1);
  await back(page);
  school.release();
  await delay(1000);
  expect(school.count(view)).toBe(1);
});

test("an open thread cleared of its saved data shows nothing from before while it is read again", async ({
  page, schoolHandler, backendHandler,
}) => {
  const school = forumSchool();
  schoolHandler.respond = school.respond;
  backendHandler.respond = fakeTeachingTerm;
  const panel = await openForum(page, /Lab forum/);
  school.state.fail = posts;
  await discussion(page).click();
  // Until the replies are read, the post the list already holds stands for the thread.
  await expect(panel).toContainText("Opening words");
  school.state.fail = "";
  school.state.hold = posts;
  await page.evaluate(() => window.tigerDuck.clearMoodleCache());
  await expect.poll(school.holding).toBe(1);
  await expect(panel).not.toContainText("Opening words");
  await expect(panel.getByRole("progressbar")).toBeVisible();
  school.release();
  await expect(panel).toContainText("Reply body 1");
});
