import type { RequestListener } from "node:http";
import type { Page } from "@playwright/test";
import { fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { fakeMoodleCourse } from "./fixtures/moodle-course";
import { expect, test } from "./fixtures/network";
import { signInToSchool } from "./fixtures/sign-in";

test.use({ systemLanguages: ["en-US"] });

/** A course whose reads of `function` answer as told: the course's answer, a lost connection, or held back. */
function answeringSchool(wsfunction: string) {
  const course = fakeMoodleCourse();
  const school = {
    answer: "course" as "lost" | "held" | "course",
    /** Lets the held read through, as whatever `answer` is by then. */
    release: undefined as (() => void) | undefined,
    respond: (async (request, response) => {
      const asked = new URL(request.url ?? "/", "http://localhost").searchParams.get("wsfunction");
      // The thread has a reply on its way, which is when Mac shows progress under its opening post.
      if (asked === "mod_forum_get_forum_discussions" && wsfunction === "mod_forum_get_discussion_posts")
        return response.end(JSON.stringify({ discussions: [{ discussion: 9, name: "Discussion 1", message: "Article 1", numreplies: 1 }] }));
      if (asked === wsfunction) {
        if (school.answer === "held") await new Promise<void>(resolve => { school.release = resolve; });
        if (school.answer === "lost") return response.destroy();
      }
      return course.respond(request, response);
    }) as RequestListener,
  };
  return school;
}

async function openCourse(page: Page) {
  await signInToSchool(page);
  await page.clock.install();
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  return page.getByRole("dialog");
}

// The other pages have no entry on the course until they have something to show, so only these three
// can be open with nothing.
const pages = [
  { name: "a forum's discussions", read: "mod_forum_get_forum_discussions", path: [/Forums 2/, /Lab forum/], text: "Discussion 1" },
  { name: "a thread's replies", read: "mod_forum_get_discussion_posts", path: [/Forums 2/, /Lab forum/, /Discussion 1/], text: "Reply body 1" },
  { name: "the announcements", read: "mod_forum_get_forum_discussions", path: [/Announcements 1/], text: "Bulletin 1" },
];

for (const { name, read, path, text } of pages) {
  test(`${name} with nothing to show turns to progress for Retry, Ctrl+R and the scheduled update`, async ({
    page, schoolHandler, backendHandler,
  }) => {
    const school = answeringSchool(read);
    schoolHandler.respond = school.respond;
    backendHandler.respond = fakeTeachingTerm;
    const panel = await openCourse(page);
    for (const button of path.slice(0, -1)) await panel.getByRole("button", { name: button }).click();
    // The entry has to be there before the page's own read starts failing.
    await expect(panel.getByRole("button", { name: path.at(-1) })).toBeVisible();
    school.answer = "lost";
    await panel.getByRole("button", { name: path.at(-1) }).click();
    const failure = panel.getByRole("alert");
    const progress = panel.getByRole("progressbar");
    await expect(failure).toHaveText("Unable to connect. Please check your network connection.");
    await expect(progress).toHaveCount(0);
    for (const update of [
      () => panel.getByRole("button", { name: "Retry" }).click(),
      () => page.keyboard.press("Control+r"),
      async () => {
        await page.evaluate(() => window.dispatchEvent(new FocusEvent("focus")));
        await page.clock.fastForward(300_000);
      },
    ]) {
      school.answer = "held";
      school.release = undefined;
      await update();
      await expect.poll(() => !!school.release).toBe(true);
      await expect(progress).toBeVisible();
      await expect(failure).toHaveCount(0);
      school.answer = "lost";
      school.release!();
      await expect(failure).toBeVisible();
      await expect(progress).toHaveCount(0);
    }
    school.answer = "course";
    await panel.getByRole("button", { name: "Retry" }).click();
    await expect(panel).toContainText(text);
    await expect(failure).toHaveCount(0);
  });
}
