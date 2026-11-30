import type { Page } from "@playwright/test";
import { withDesktop } from "./fixtures/electron";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { signInToSchool } from "./fixtures/sign-in";
import { fakeTimetable } from "./fixtures/timetable";

test.use({ systemLanguages: ["en-US"] });

const entries = [
  { page: "Summary", path: [], text: "Overview" },
  { page: "Materials", path: [/Materials 1/], text: "Section" },
  { page: "Grades", path: [/Grades 1/], text: "Quiz" },
  { page: "Members", path: [/Members 1/], text: "Student" },
  { page: "Member profile", path: [/Members 1/, /Student/], text: "Lab group" },
  { page: "Forums", path: [/Forums 2/], text: "General" },
  { page: "Discussions", path: [/Forums 2/, /Lab forum/], text: "Discussion" },
  { page: "Thread", path: [/Forums 2/, /Lab forum/, /Discussion/], text: "Reply body" },
  { page: "Announcements", path: [/Announcements 1/], text: "Bulletin" },
  { page: "Article", path: [/Announcements 1/, /Bulletin/], text: "Article" },
];

async function course(page: Page) {
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
}

function schoolData() {
  const roster = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
  const state = { revision: 1, token: "fixture-webservice-token" };
  const resources = new Set(["core_course_get_courses_by_field", "core_course_get_contents", "gradereport_user_get_grade_items",
    "core_enrol_get_enrolled_users", "mod_forum_get_forums_by_courses", "mod_forum_get_forum_discussions",
    "mod_forum_get_discussion_posts", "mod_forum_view_forum_discussion"]);
  const respond: import("node:http").RequestListener = async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const op = url.searchParams.get("wsfunction") ?? "";
    if (!resources.has(op)) {
      const moodle = fakeAssignmentSchool({ webserviceToken: state.token, memberCourses: new Map([[43, []]]) });
      return op || url.pathname === "/mobile-result" ? moodle(req, res) : roster(req, res);
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const fields = new URLSearchParams(Buffer.concat(chunks).toString());
    const n = state.revision;
    const json = (value: unknown) => res.end(JSON.stringify(value));
    if (fields.get("wstoken") !== state.token) return json({ errorcode: "invalidtoken" });
    switch (op) {
      case "core_course_get_courses_by_field":
        return json({ courses: [{ id: 3, summary: `Overview ${n}` }] });
      case "core_course_get_contents":
        return json([{ id: 1, name: `Section ${n}`, modules: [{ id: 2, instance: 3, name: "Notes",
          modname: "url", contents: [{ type: "url", fileurl: "https://example.edu/" }] }] }]);
      case "gradereport_user_get_grade_items":
        return json({ usergrades: [{ userid: 42, gradeitems: [{ id: 1, itemtype: "mod", itemname: `Quiz ${n}`,
          gradeformatted: "7", graderaw: 7, grademax: 10 }] }] });
      case "core_enrol_get_enrolled_users":
        return json([{ id: 43, fullname: `Student ${n}`, groups: [{ name: `Lab group ${n}` }], roles: [{ shortname: "student" }] }]);
      case "mod_forum_get_forums_by_courses":
        return json([{ id: 1, course: 3, type: "news", numdiscussions: 1 },
          { id: 2, course: 3, name: "Lab forum", type: "general", numdiscussions: 1 },
          { id: 3, course: 3, name: `General ${n}`, type: "general", numdiscussions: 1 }]);
      case "mod_forum_get_discussion_posts":
        return json({ posts: [{ id: 1, subject: "Opening post", message: `Reply body ${n}` }] });
      case "mod_forum_view_forum_discussion":
        return json({ status: true });
      case "mod_forum_get_forum_discussions":
        return json({ discussions: [{ discussion: 9, name: fields.get("forumid") === "1" ? `Bulletin ${n}` : `Discussion ${n}`,
          message: `Article ${n}` }] });
    }
  };
  return { state, respond };
}

for (const entry of entries) {
  test(`${entry.page} refreshes on schedule, renews an expired token, and survives an offline restart`, async ({
    desktopOptions, schoolHandler, backendHandler,
  }, testInfo) => {
    const { state, respond } = schoolData();
    schoolHandler.respond = respond;
    backendHandler.respond = fakeTeachingTerm;
    async function open(page: Page) {
      await course(page);
      const panel = page.getByRole("dialog");
      if (entry.page === "Summary") await panel.getByText("Course summary", { exact: true }).click();
      for (const name of entry.path) await panel.getByRole("button", { name }).click();
      return panel;
    }
    const options = { ...desktopOptions, testKeystore: "available" as const };
    await withDesktop(async desktop => {
      const page = await desktop.firstWindow();
      await signInToSchool(page);
      await page.clock.install();
      const panel = await open(page);
      await expect(panel).toContainText(`${entry.text} 1`);
      state.revision = 2;
      await page.evaluate(() => window.dispatchEvent(new FocusEvent("focus")));
      await page.clock.fastForward(["Members", "Member profile"].includes(entry.page) ? 1_800_000 : 300_000);
      await expect(panel).toContainText(`${entry.text} 2`);
      state.revision = 3;
      state.token = "renewed-course-token";
      await page.keyboard.press("Control+r");
      await expect(panel).toContainText(`${entry.text} 3`);
    }, testInfo, options);
    schoolHandler.respond = backendHandler.respond = request => request.destroy();
    await withDesktop(async desktop => {
      const panel = await open(await desktop.firstWindow());
      await expect(panel).toContainText(`${entry.text} 3`);
      await expect(panel.getByRole("alert")).toBeVisible();
    }, testInfo, options);
  });

  test(`${entry.page} offers sign-in and retains content when renewal needs credentials`, async ({
    desktopOptions, schoolHandler, backendHandler,
  }, testInfo) => {
    const { state, respond } = schoolData();
    schoolHandler.respond = respond;
    backendHandler.respond = fakeTeachingTerm;
    await withDesktop(async desktop => {
      const page = await desktop.firstWindow();
      await signInToSchool(page);
      await course(page);
      const panel = page.getByRole("dialog");
      if (entry.page === "Summary") await panel.getByText("Course summary", { exact: true }).click();
      for (const name of entry.path) await panel.getByRole("button", { name }).click();
      await expect(panel).toContainText(`${entry.text} 1`);
      state.token = "expired-session-replacement";
      await page.keyboard.press("Control+r");
      await expect(panel.getByRole("alert")).toContainText("Session expired");
      await expect(panel).toContainText(`${entry.text} 1`);
      await panel.getByRole("button", { name: "Sign in again" }).click();
      await expect(page.getByRole("textbox", { name: "Student ID" })).toBeVisible();
    }, testInfo, { ...desktopOptions, testKeystore: "unavailable" });
  });
}
