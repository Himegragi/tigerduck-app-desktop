import type { RequestListener } from "node:http";
import type { Page } from "@playwright/test";
import { fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { fakeMoodleCourse } from "./fixtures/moodle-course";
import { expect, test } from "./fixtures/network";
import { signInToSchool } from "./fixtures/sign-in";

test.use({ systemLanguages: ["en-US"] });

// Like Mac's `MoodleFeed` and `MoodleRefreshTimer` (Stores/Moodle/MoodleFeed.swift:60-70,
// MoodleRefreshTimer.swift:4-11, 62-66), a course opened again shows what it saved and reads only
// what is out of date: after five minutes, the member list after thirty.

/** A course that records the Moodle reads made of it, with `answer` able to replace one. */
function recordingSchool(answer: (wsfunction: string) => unknown = () => undefined) {
  const course = fakeMoodleCourse();
  const reads: string[] = [];
  const respond: RequestListener = (request, response) => {
    const asked = new URL(request.url ?? "/", "http://localhost").searchParams.get("wsfunction");
    if (asked) reads.push(asked);
    const replaced = asked && answer(asked);
    if (replaced) return response.end(JSON.stringify(replaced));
    return course.respond(request, response);
  };
  return { respond, reads, state: course.state };
}

const courseEntry = (page: Page) => page.getByRole("button", { name: /^Networks/ }).first();

async function openCourse(page: Page) {
  await signInToSchool(page);
  await page.clock.install();
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await courseEntry(page).click();
  return page.getByRole("dialog");
}

async function closeCourse(page: Page) {
  await page.mouse.click(5, 5);
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

/** Everything the course shows on itself has arrived. */
async function loaded(page: Page) {
  const panel = page.getByRole("dialog");
  for (const entry of [/Materials 1/, /Grades 1/, /Members 1/, /Forums 2/, /Announcements 1/])
    await expect(panel.getByRole("button", { name: entry })).toBeVisible();
  // Long enough for the saved copies to be written and for any further read to reach the school.
  await page.waitForTimeout(1000);
}

test("a course opened again reads only the pages that are out of date, as Mac does", async ({
  page, schoolHandler, backendHandler,
}) => {
  const school = recordingSchool();
  schoolHandler.respond = school.respond;
  backendHandler.respond = fakeTeachingTerm;
  const panel = await openCourse(page);
  await loaded(page);
  await closeCourse(page);
  school.state.revision = 2;
  const reopen = async () => {
    school.reads.length = 0;
    await courseEntry(page).click();
    await loaded(page);
  };
  await reopen();
  expect(school.reads).toEqual([]);
  await panel.getByRole("button", { name: /Materials 1/ }).click();
  await expect(panel).toContainText("Section 1");
  expect(school.reads).toEqual([]);
  // Asking for it still reads it.
  await page.keyboard.press("Control+r");
  await expect(panel).toContainText("Section 2");
  await page.keyboard.press("Escape");
  await closeCourse(page);

  await page.clock.fastForward(300_000);
  await reopen();
  expect(school.reads).toContain("gradereport_user_get_grade_items");
  expect(school.reads).not.toContain("core_enrol_get_enrolled_users");
  await closeCourse(page);

  await page.clock.fastForward(1_500_000);
  await reopen();
  expect(school.reads).toContain("core_enrol_get_enrolled_users");
  await closeCourse(page);

  // A copy saved after the present time, as after the clock was put back, is not taken for fresh.
  await page.clock.setSystemTime(Date.now() - 3_600_000);
  await reopen();
  expect(school.reads).toContain("gradereport_user_get_grade_items");
  expect(school.reads).toContain("core_enrol_get_enrolled_users");
});

test("a thread read before the course is closed is still read when the course is opened again", async ({
  page, schoolHandler, backendHandler,
}) => {
  // Once the thread is read the lists cannot be read again, so only the saved copies can know it was.
  const school = recordingSchool(wsfunction => {
    if (/forums_by_courses|forum_discussions/.test(wsfunction) && school.reads.includes("mod_forum_view_forum_discussion"))
      return { errorcode: "dmlreadexception" };
    if (wsfunction === "mod_forum_get_forums_by_courses") return [
      { id: 1, course: 3, type: "news", numdiscussions: 1 },
      { id: 2, course: 3, name: "Lab forum", type: "general", numdiscussions: 1, unreadpostscount: 1 },
    ];
    if (wsfunction === "mod_forum_get_forum_discussions")
      return { discussions: [{ discussion: 9, name: "Discussion 9", message: "Body", numunread: 1 }] };
  });
  schoolHandler.respond = school.respond;
  backendHandler.respond = fakeTeachingTerm;
  const panel = await openCourse(page);
  await panel.getByRole("button", { name: /Forums 1/ }).click();
  const discussion = panel.getByRole("button", { name: /Discussion 9/ });
  await expect(discussion).toContainText("Unread");
  await discussion.click();
  await expect(panel).toContainText("Reply body 1");
  await expect.poll(() => school.reads).toContain("mod_forum_view_forum_discussion");
  await page.waitForTimeout(1000);
  await page.keyboard.press("Escape");
  await expect(discussion).toBeVisible();
  await page.waitForTimeout(1000);
  await page.keyboard.press("Escape");
  await closeCourse(page);
  school.reads.length = 0;
  await courseEntry(page).click();
  await expect(panel.getByRole("button", { name: /Forums 1/ })).not.toContainText("Unread");
  await panel.getByRole("button", { name: /Forums 1/ }).click();
  // The only forum is the list itself, so its discussions are next.
  await expect(discussion).toBeVisible();
  await expect(discussion).not.toContainText("Unread");
  expect(school.reads).not.toContain("mod_forum_get_forum_discussions");
});
