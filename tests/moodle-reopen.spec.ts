import type { RequestListener } from "node:http";
import type { Page } from "@playwright/test";
import { fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { fakeMoodleCourse } from "./fixtures/moodle-course";
import { expect, test } from "./fixtures/network";
import { fakeSchoolLogin } from "./fixtures/school-login";
import { openSettings, signOutInSettings } from "./fixtures/settings";
import { loginScreen, signInToSchool } from "./fixtures/sign-in";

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

const back = (page: Page) => page.keyboard.press("Escape");

test("going back to a page within the course asks for nothing while it is fresh, and shows what was read", async ({
  page, schoolHandler, backendHandler,
}) => {
  const school = recordingSchool(wsfunction => {
    if (wsfunction === "mod_forum_get_forums_by_courses") return [
      { id: 1, course: 3, type: "news", numdiscussions: 1, unreadpostscount: 1 },
      { id: 2, course: 3, name: "Lab forum", type: "general", numdiscussions: 1, unreadpostscount: 1 },
      { id: 3, course: 3, name: "General forum", type: "general", numdiscussions: 1 },
    ];
    if (wsfunction === "mod_forum_get_forum_discussions")
      return { discussions: [{ discussion: 9, name: "Discussion 9", message: "Body", numunread: 1 }] };
  });
  schoolHandler.respond = school.respond;
  backendHandler.respond = fakeTeachingTerm;
  const panel = await openCourse(page);
  const announcements = panel.getByRole("button", { name: /Announcements.*1/ });
  const forums = panel.getByRole("button", { name: /Forums.*2/ });
  const lab = panel.getByRole("button", { name: /Lab forum/ });
  const general = panel.getByRole("button", { name: /General forum/ });
  const discussion = panel.getByRole("button", { name: /Discussion 9/ });
  await announcements.click();
  await expect(discussion).toBeVisible();
  await back(page);
  await forums.click();
  for (const forum of [general, lab]) {
    await forum.click();
    await expect(discussion).toBeVisible();
    await back(page);
  }
  await lab.click();
  await expect(discussion).toContainText("Unread");
  await page.waitForTimeout(1000);
  school.reads.length = 0;
  await discussion.click();
  await expect(panel).toContainText("Reply body 1");
  await expect.poll(() => school.reads).toContain("mod_forum_view_forum_discussion");
  await page.waitForTimeout(1000);
  await back(page);
  await expect(discussion).not.toContainText("Unread");
  await back(page);
  await expect(lab).not.toContainText("Unread");
  await general.click();
  await expect(discussion).toBeVisible();
  await back(page);
  await lab.click();
  await expect(discussion).not.toContainText("Unread");
  await back(page);
  await back(page);
  await expect(forums).not.toContainText("Unread");
  await announcements.click();
  await expect(discussion).toBeVisible();
  await page.waitForTimeout(1000);
  // Only the thread itself was read.
  expect(school.reads).toEqual(["mod_forum_get_discussion_posts", "mod_forum_view_forum_discussion"]);
});

/** A course whose page reads can be held back, so that what shows meanwhile is what was saved. */
function holdingSchool(course = fakeMoodleCourse(),
  holds = /get_contents|grade_items|enrolled_users|mod_forum_get|courses_by_field|mod_assign_get_assignments/) {
  const held: (() => void)[] = [];
  const school = {
    state: course.state,
    holding: false,
    /** What a read of a page gets instead of the course's answer. */
    refusal: undefined as string | undefined,
    held,
    release() {
      school.holding = false;
      for (const answer of held.splice(0)) answer();
    },
    respond: (async (request, response) => {
      const asked = new URL(request.url ?? "/", "http://localhost").searchParams.get("wsfunction") ?? "";
      if (holds.test(asked)) {
        if (school.holding) await new Promise<void>(resolve => held.push(resolve));
        // The app gives up on a read whose account or saved data is gone.
        if (response.destroyed) return;
        if (school.refusal) return response.end(JSON.stringify({ errorcode: school.refusal }));
      }
      return course.respond(request, response);
    }) as RequestListener,
  };
  return school;
}

const savedPages = [
  { path: [/Materials 1/], text: "Section" },
  { path: [/Grades 1/], text: "Quiz" },
  { path: [/Members 1/], text: "Student" },
  { path: [/Members 1/, /Student/], text: "Shared course" },
  { path: [/Forums 2/], text: "General" },
  { path: [/Forums 2/, /Lab forum/], text: "Discussion" },
  { path: [/Forums 2/, /Lab forum/, /Discussion/], text: "Reply body" },
  { path: [/Announcements 1/], text: "Bulletin" },
];

async function visitAssignments(page: Page) {
  const panel = page.getByRole("dialog");
  await panel.getByRole("button", { name: /^Assignments/ }).click();
  await expect(panel.getByRole("button", { name: /Group network report/ })).toBeVisible();
  await back(page);
}

async function visit(page: Page, { path, text }: (typeof savedPages)[number], revision: number) {
  const panel = page.getByRole("dialog");
  for (const name of path) await panel.getByRole("button", { name }).first().click();
  await expect(panel).toContainText(`${text} ${revision}`);
  for (let depth = 0; depth < path.length; depth++) await back(page);
}

test("a copy out of date shows at once while it is read again, as Mac does", async ({
  page, schoolHandler, backendHandler,
}) => {
  const school = holdingSchool();
  schoolHandler.respond = school.respond;
  backendHandler.respond = fakeTeachingTerm;
  const panel = await openCourse(page);
  await panel.getByText("Course summary", { exact: true }).click();
  await expect(panel).toContainText("Overview 1");
  await expect(panel.getByRole("button", { name: /^Assignments/ })).toBeVisible();
  for (const entry of savedPages) await visit(page, entry, 1);
  await visitAssignments(page);
  await closeCourse(page);

  school.state.revision = 2;
  school.holding = true;
  await page.clock.fastForward(1_800_000);
  await courseEntry(page).click();
  await panel.getByText("Course summary", { exact: true }).click();
  await expect(panel).toContainText("Overview 1");
  await expect(panel.getByRole("button", { name: /^Assignments/ })).toBeVisible();
  for (const entry of savedPages) await visit(page, entry, 1);
  await visitAssignments(page);
  expect(school.held.length).toBeGreaterThan(0);
  school.release();
  await expect(panel).toContainText("Overview 2");
  for (const entry of savedPages) await visit(page, entry, 2);
  await closeCourse(page);

  // A read that fails leaves the copy on screen, noted as Mac notes it.
  school.refusal = "dmlreadexception";
  await page.clock.fastForward(1_800_000);
  await courseEntry(page).click();
  await panel.getByRole("button", { name: /Materials 1/ }).click();
  await expect(panel).toContainText("Section 2");
  await expect(panel.locator(".moodle-refresh-note button")).toBeVisible();
});

/** Whether the saved copy of the Lab forum's list has its one discussion as unread. */
const savedUnread = (page: Page) => page.evaluate(async () => {
  const { data } = await window.tigerDuck.getSavedMoodlePage("discussions", 2);
  return (data as import("../src/shared/course-forums").ForumDiscussion[] | undefined)?.[0].unread;
});

/** A course whose discussion lists can be held, and keep calling their thread unread. */
function unreadForumSchool() {
  const course = fakeMoodleCourse();
  return holdingSchool({ state: course.state, respond: (request, response) => {
    const asked = new URL(request.url ?? "/", "http://localhost").searchParams.get("wsfunction");
    // Moodle answers as it did before the thread was viewed.
    if (asked === "mod_forum_get_forum_discussions") return response.end(JSON.stringify({ discussions: [
      { discussion: 9, name: `Discussion ${course.state.revision}`, message: "Body", numunread: 1 }] }));
    return course.respond(request, response);
  } }, /mod_forum_get_forum/);
}

/** Opens the Lab forum, then closes the course and opens it again with its copies out of date and reads held. */
async function reopenForumHeld(page: Page, school: ReturnType<typeof holdingSchool>) {
  const panel = await openCourse(page);
  const discussion = panel.getByRole("button", { name: /Discussion/ });
  const open = async () => {
    await panel.getByRole("button", { name: /Forums 2/ }).click();
    await panel.getByRole("button", { name: /Lab forum/ }).click();
    await expect(discussion).toBeVisible();
  };
  await open();
  await page.waitForTimeout(1000);
  await closeCourseFromForum(page);
  await page.clock.fastForward(300_000);
  school.holding = true;
  await courseEntry(page).click();
  await open();
  await expect(discussion).toContainText("Unread");
  await expect.poll(() => school.held.length).toBeGreaterThan(0);
  return { panel, discussion };
}

test("a thread marked read while its list is read again stays read when that read lands", async ({
  page, schoolHandler, backendHandler,
}) => {
  const school = unreadForumSchool();
  schoolHandler.respond = school.respond;
  backendHandler.respond = fakeTeachingTerm;
  const { panel, discussion } = await reopenForumHeld(page, school);
  await discussion.click();
  await expect(panel).toContainText("Reply body");
  // The read held since before the view lands only once the saved list shows the mark.
  await expect.poll(() => savedUnread(page)).toBe(false);
  school.release();
  await page.waitForTimeout(1000);
  expect(await savedUnread(page)).toBe(false);
  // The list is still out of date, so going back to it reads it again; what shows meanwhile keeps the mark.
  school.holding = true;
  await back(page);
  await expect.poll(() => school.held.length).toBeGreaterThan(0);
  await expect(discussion).not.toContainText("Unread");
  school.release();
});

test("a list read that lands as the mark is being saved does not take the mark back", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  const school = unreadForumSchool();
  schoolHandler.respond = school.respond;
  backendHandler.respond = fakeTeachingTerm;
  const { panel, discussion } = await reopenForumHeld(page, school);
  // The disk is slow to give the mark the list it changes, so the held read lands in between.
  await desktop.evaluate(() => {
    const files = process.getBuiltinModule("node:fs/promises") as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
    const original = files.readFile;
    const disk = Promise.withResolvers<void>();
    let slowed = false;
    Reflect.set(globalThis, "answerDisk", disk.resolve);
    files.readFile = async (...args) => {
      const path = String(args[0]).replaceAll("\\", "/");
      if (slowed || !path.endsWith("/discussions/2.json")) return original(...args);
      slowed = true;
      Reflect.set(globalThis, "markWaits", true);
      await disk.promise;
      return original(...args);
    };
  });
  await discussion.click();
  await expect(panel).toContainText("Reply body");
  await expect.poll(() => desktop.evaluate(() => Reflect.get(globalThis, "markWaits"))).toBe(true);
  school.release();
  await page.waitForTimeout(1000);
  await desktop.evaluate(() => (Reflect.get(globalThis, "answerDisk") as () => void)());
  await page.waitForTimeout(1000);
  expect(await savedUnread(page)).toBe(false);
});

async function closeCourseFromForum(page: Page) {
  await back(page);
  await back(page);
  await closeCourse(page);
}

for (const change of ["signed out for another account", "cleared of its saved data"] as const) {
  test(`a course ${change} while a saved copy is read again shows nothing of that copy`, async ({
    desktop, page, schoolHandler, backendHandler,
  }) => {
    const school = holdingSchool();
    const otherStudent = "FIXTURE-OTHER";
    const other = holdingSchool(fakeMoodleCourse());
    const signIn = fakeSchoolLogin({ studentIds: [otherStudent] });
    let active = school;
    schoolHandler.respond = (request, response) => {
      const url = new URL(request.url ?? "/", "http://localhost");
      if (active === other && request.method === "POST" && url.pathname === "/account/login") return signIn(request, response);
      return active.respond(request, response);
    };
    backendHandler.respond = fakeTeachingTerm;
    const panel = await openCourse(page);
    const materials = panel.getByRole("button", { name: /Materials 1/ });
    await materials.click();
    await expect(panel).toContainText("Section 1");
    await back(page);
    await closeCourse(page);
    school.holding = true;
    await page.clock.fastForward(300_000);
    await courseEntry(page).click();
    await materials.click();
    await expect(panel).toContainText("Section 1");
    await expect.poll(() => school.held.length).toBeGreaterThan(0);

    if (change === "cleared of its saved data") {
      const settings = await openSettings(desktop, page, "other");
      school.state.revision = 2;
      await settings.getByRole("region", { name: "Moodle materials" }).getByRole("button", { name: "Clear cache" }).click();
      await expect(panel).not.toContainText("Section 1");
      school.release();
      await expect(panel).toContainText("Section 2");
    } else {
      const settings = await signOutInSettings(desktop, page);
      await expect(await loginScreen(page)).toBeVisible();
      await settings.close();
      other.state.revision = 3;
      active = other;
      await signInToSchool(page, { studentId: otherStudent });
      await expect(await loginScreen(page)).toHaveCount(0);
      other.holding = true;
      await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
      await courseEntry(page).click();
      // The departed account's read is answered only now.
      school.release();
      await page.waitForTimeout(1000);
      await expect(page.getByRole("dialog")).not.toContainText("Section");
      await expect(materials).toHaveCount(0);
      other.release();
      await materials.click();
      await expect(panel).toContainText("Section 3");
    }
  });
}
