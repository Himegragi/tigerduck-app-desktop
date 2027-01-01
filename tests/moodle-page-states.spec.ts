import type { RequestListener, ServerResponse } from "node:http";
import type { Page } from "@playwright/test";
import { withDesktop } from "./fixtures/electron";
import { fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { fakeMoodleCourse } from "./fixtures/moodle-course";
import { expect, test } from "./fixtures/network";
import { fakeSchoolLogin } from "./fixtures/school-login";
import { openSettings } from "./fixtures/settings";
import { loginScreen, signInToSchool } from "./fixtures/sign-in";

test.use({ systemLanguages: ["en-US"] });

/** What the school answers in place of the course. */
const faults = {
  lost: (response: ServerResponse) => response.destroy(),
  /** Moodle's page for an upgrade from the command line. */
  upgrading: (response: ServerResponse) => response.writeHead(503, { "retry-after": "300" }).end("<h1>Maintenance</h1>"),
  maintenance: (response: ServerResponse) => response.end(JSON.stringify({ errorcode: "sitemaintenance" })),
  broken: (response: ServerResponse) => response.writeHead(500).end("<h1>Error</h1>"),
  refusing: (response: ServerResponse) => response.end(JSON.stringify({ errorcode: "dmlreadexception" })),
};
type Fault = keyof typeof faults;

/** A course whose reads of `function` answer as told: the course's answer, a fault, or held back. */
function answeringSchool(wsfunction: string) {
  const course = fakeMoodleCourse();
  const school = {
    answer: "course" as Fault | "held" | "course",
    /** Lets the held read through, as whatever `answer` is by then. */
    release: undefined as (() => void) | undefined,
    /** How many reads of `function` have been answered with a fault. */
    failed: 0,
    respond: (async (request, response) => {
      const asked = new URL(request.url ?? "/", "http://localhost").searchParams.get("wsfunction");
      // The thread has a reply on its way, which is when Mac shows progress under its opening post.
      if (asked === "mod_forum_get_forum_discussions" && wsfunction === "mod_forum_get_discussion_posts")
        return response.end(JSON.stringify({ discussions: [{ discussion: 9, name: "Discussion 1", message: "Article 1", numreplies: 1 }] }));
      if (asked === wsfunction) {
        if (school.answer === "held") await new Promise<void>(resolve => { school.release = resolve; });
        if (school.answer !== "course" && school.answer !== "held") {
          school.failed++;
          return faults[school.answer](response);
        }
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

test("a page with nothing to show words each failure as Mac does", async ({ page, schoolHandler, backendHandler }) => {
  const school = answeringSchool("mod_forum_get_forum_discussions");
  schoolHandler.respond = school.respond;
  backendHandler.respond = fakeTeachingTerm;
  const panel = await openCourse(page);
  await panel.getByRole("button", { name: /Forums 2/ }).click();
  await expect(panel.getByRole("button", { name: /Lab forum/ })).toBeVisible();
  school.answer = "lost";
  await panel.getByRole("button", { name: /Lab forum/ }).click();
  const failure = panel.getByRole("alert");
  await expect(failure).toHaveText("Unable to connect. Please check your network connection.");
  await expect(panel.locator("svg.lucide-wifi-off")).toBeVisible();
  for (const [fault, message] of [
    ["upgrading", "Moodle is under maintenance. Try again later."],
    ["maintenance", "Moodle is under maintenance. Try again later."],
    ["broken", "Moodle returned an unexpected HTTP status: 500"],
    ["refusing", "Moodle returned a malformed response: dmlreadexception"],
  ] as const) {
    school.answer = fault;
    await panel.getByRole("button", { name: "Retry" }).click();
    await expect(failure, fault).toHaveText(message);
    await expect(panel.locator("svg.lucide-triangle-alert")).toBeVisible();
    await expect(panel.locator("svg.lucide-wifi-off")).toHaveCount(0);
  }
});

const savedPages = [
  { read: "core_course_get_contents", path: [/Materials 1/], content: "Section 1" },
  { read: "gradereport_user_get_grade_items", path: [/Grades 1/], content: "Quiz 1" },
  { read: "core_enrol_get_enrolled_users", path: [/Members 1/], content: "Student 1" },
  { read: "mod_forum_get_forums_by_courses", path: [/Forums 2/], content: "General 1" },
  { read: "mod_forum_get_forum_discussions", path: [/Forums 2/, /Lab forum/], content: "Discussion 1" },
  { read: "mod_forum_get_discussion_posts", path: [/Forums 2/, /Lab forum/, /Discussion 1/], content: "Reply body 1" },
  { read: "mod_forum_get_forum_discussions", path: [/Announcements 1/], content: "Bulletin 1" },
];

for (const { read, path, content } of savedPages) {
  test(`${content} stays through a failed update, which Mac notes for 3 seconds`, async ({
    page, schoolHandler, backendHandler,
  }) => {
    const school = answeringSchool(read);
    schoolHandler.respond = school.respond;
    backendHandler.respond = fakeTeachingTerm;
    const panel = await openCourse(page);
    for (const button of path) await panel.getByRole("button", { name: button }).click();
    await expect(panel).toContainText(content);
    const note = panel.locator(".moodle-refresh-note button");
    for (const [fault, message] of [
      ["lost", "Unable to connect. Please check your network connection."],
      ["upgrading", "Moodle is under maintenance. Try again later."],
      ["broken", "Couldn't refresh"],
    ] as const) {
      school.answer = fault;
      await page.keyboard.press("Control+r");
      await expect(note, fault).toHaveText(message);
      await expect(panel).toContainText(content);
      await expect(panel.getByRole("alert")).toHaveCount(0);
      await expect(panel.getByRole("button", { name: "Retry" })).toHaveCount(0);
      await page.clock.fastForward(3000);
      await expect(note).toHaveCount(0);
    }
  });
}

// The course reads these for its counts, so the update has often failed before the page is opened.
for (const { read, path, content } of savedPages.slice(0, 4)) {
  test(`opening ${content} after its update already failed notes it, as Mac does`, async ({
    page, schoolHandler, backendHandler,
  }) => {
    const school = answeringSchool(read);
    schoolHandler.respond = school.respond;
    backendHandler.respond = fakeTeachingTerm;
    const panel = await openCourse(page);
    await panel.getByRole("button", { name: path[0] }).click();
    await expect(panel).toContainText(content);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    // Old enough for Mac to read the page again on opening it.
    await page.clock.fastForward(1_800_000);
    school.answer = "lost";
    await page.getByRole("button", { name: /^Networks/ }).first().click();
    await expect.poll(() => school.failed).toBeGreaterThan(0);
    // Long enough for the failed answer to reach the course.
    await page.waitForTimeout(500);
    await panel.getByRole("button", { name: path[0] }).click();
    await expect(panel.locator(".moodle-refresh-note button"))
      .toHaveText("Unable to connect. Please check your network connection.");
    await expect(panel).toContainText(content);
  });
}

// Mac reads a page again on opening it only when what it holds is out of date.
for (const { read, path, content, interval } of [
  { read: "core_course_get_contents", path: [/Materials 1/], content: "Section 1", interval: 300_000 },
  { read: "gradereport_user_get_grade_items", path: [/Grades 1/], content: "Quiz 1", interval: 300_000 },
  { read: "core_enrol_get_enrolled_users", path: [/Members 1/], content: "Student 1", interval: 1_800_000 },
  { read: "mod_forum_get_forum_discussions", path: [/Forums 2/, /Lab forum/], content: "Discussion 1", interval: 300_000 },
  { read: "mod_forum_get_forum_discussions", path: [/Announcements 1/], content: "Bulletin 1", interval: 300_000 },
]) {
  test(`${content} whose update failed is read again on opening only once it is out of date`, async ({
    page, schoolHandler, backendHandler,
  }) => {
    const school = answeringSchool(read);
    schoolHandler.respond = school.respond;
    backendHandler.respond = fakeTeachingTerm;
    const panel = await openCourse(page);
    for (const button of path) await panel.getByRole("button", { name: button }).click();
    await expect(panel).toContainText(content);
    const note = panel.locator(".moodle-refresh-note button");
    school.answer = "lost";
    await page.keyboard.press("Control+r");
    await expect(note).toBeVisible();
    const open = () => panel.getByRole("button", { name: path.at(-1) }).click();
    await page.keyboard.press("Escape");
    let before = school.failed;
    await open();
    await expect(panel).toContainText(content);
    // Long enough for a read to have reached the school.
    await page.waitForTimeout(1000);
    expect(school.failed).toBe(before);
    await expect(note).toHaveCount(0);
    // Asking for it still reads it.
    await page.keyboard.press("Control+r");
    await expect.poll(() => school.failed).toBeGreaterThan(before);
    await page.keyboard.press("Escape");
    await page.clock.fastForward(interval);
    // Let any update of the page left behind finish.
    await page.waitForTimeout(1000);
    before = school.failed;
    await open();
    await expect.poll(() => school.failed).toBeGreaterThan(before);
  });
}

test("a saved copy that is still fresh is not read again when the course is opened again", async ({
  page, schoolHandler, backendHandler,
}) => {
  const school = answeringSchool("core_course_get_contents");
  schoolHandler.respond = school.respond;
  backendHandler.respond = fakeTeachingTerm;
  const panel = await openCourse(page);
  const files = () => panel.getByRole("button", { name: /Materials 1/ });
  await expect(files()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  school.answer = "lost";
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  await files().click();
  await expect(panel).toContainText("Section 1");
  // Long enough for a read to have reached the school.
  await page.waitForTimeout(1000);
  expect(school.failed).toBe(0);
  await expect(panel.locator(".moodle-refresh-note button")).toHaveCount(0);
});

test("a thread is read again on every opening, as on Mac, however fresh its posts are", async ({
  page, schoolHandler, backendHandler,
}) => {
  const school = answeringSchool("mod_forum_get_discussion_posts");
  schoolHandler.respond = school.respond;
  backendHandler.respond = fakeTeachingTerm;
  const panel = await openCourse(page);
  for (const button of [/Forums 2/, /Lab forum/, /Discussion 1/]) await panel.getByRole("button", { name: button }).click();
  await expect(panel).toContainText("Reply body 1");
  school.answer = "lost";
  await page.keyboard.press("Control+r");
  await expect(panel.locator(".moodle-refresh-note button")).toBeVisible();
  await page.keyboard.press("Escape");
  const before = school.failed;
  await panel.getByRole("button", { name: /Discussion 1/ }).click();
  await expect.poll(() => school.failed).toBeGreaterThan(before);
});

test("a page with nothing saved is read again on every opening", async ({ page, schoolHandler, backendHandler }) => {
  const school = answeringSchool("mod_forum_get_forum_discussions");
  schoolHandler.respond = school.respond;
  backendHandler.respond = fakeTeachingTerm;
  const panel = await openCourse(page);
  await panel.getByRole("button", { name: /Forums 2/ }).click();
  school.answer = "lost";
  const open = () => panel.getByRole("button", { name: /Lab forum/ }).click();
  for (let opening = 0; opening < 3; opening++) {
    const before = school.failed;
    await open();
    await expect.poll(() => school.failed).toBeGreaterThan(before);
    await expect(panel.getByRole("alert")).toBeVisible();
    await page.keyboard.press("Escape");
  }
});

test("a member's profile and an announcement say nothing about a failed update, as on Mac", async ({
  page, schoolHandler, backendHandler,
}) => {
  const course = fakeMoodleCourse();
  let lost = false;
  let reads = 0;
  schoolHandler.respond = (request, response) => {
    if (lost && request.url?.startsWith("/webservice/")) {
      reads++;
      return response.destroy();
    }
    return course.respond(request, response);
  };
  backendHandler.respond = fakeTeachingTerm;
  const panel = await openCourse(page);
  async function silent() {
    const before = reads;
    await page.keyboard.press("Control+r");
    await expect.poll(() => reads).toBeGreaterThan(before);
    // Long enough for the failed answer to reach the page.
    await page.waitForTimeout(500);
    await expect(panel.getByRole("alert")).toHaveCount(0);
    await expect(panel.locator(".moodle-refresh-note button")).toHaveCount(0);
  }
  await panel.getByRole("button", { name: /Members 1/ }).click();
  await panel.getByRole("button", { name: /Student 1/ }).click();
  await expect(panel).toContainText("Shared course 1");
  lost = true;
  await silent();
  await expect(panel).toContainText("Shared course 1");
  lost = false;
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await panel.getByRole("button", { name: /Announcements 1/ }).click();
  await panel.getByRole("button", { name: /Bulletin 1/ }).click();
  await expect(panel).toContainText("Article 1");
  lost = true;
  await silent();
  await expect(panel).toContainText("Article 1");
});

test("a member's profile opened for the first time says nothing of an expired session, and the course does", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  const { state, respond } = fakeMoodleCourse();
  let refused = 0;
  schoolHandler.respond = (request, response) => {
    if (state.token !== "fixture-webservice-token" && request.url?.startsWith("/webservice/")) refused++;
    return respond(request, response);
  };
  backendHandler.respond = fakeTeachingTerm;
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    const panel = await openCourse(page);
    await panel.getByRole("button", { name: /Members 1/ }).click();
    await expect(panel.getByRole("button", { name: /Student 1/ })).toBeVisible();
    state.token = "expired-session-replacement";
    await panel.getByRole("button", { name: /Student 1/ }).click();
    await expect.poll(() => refused).toBeGreaterThan(0);
    // Long enough for the refused answer to reach the page.
    await page.waitForTimeout(1000);
    await expect(panel).toContainText("Lab group 1");
    await expect(panel).not.toContainText("Shared course");
    await expect(panel.getByRole("alert")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(panel.getByRole("alert")).toContainText("Session expired");
    await expect(panel.getByRole("button", { name: "Sign in again" })).toBeVisible();
  }, testInfo, { ...desktopOptions, testKeystore: "unavailable" });
});

// An expired or refused sign-in is no different: Mac reads the out-of-date page on opening it too. The
// renewal that read asks for still waits its turn for the saved password.
for (const { sign, keystore, message } of [
  { sign: "an expired", keystore: "unavailable", message: "Session expired" },
  { sign: "a refused", keystore: "available", message: undefined },
] as const) {
  test(`${sign} sign-in does not stop an out-of-date page being read on opening, and posts no password early`, async ({
    desktopOptions, schoolHandler, backendHandler,
  }, testInfo) => {
    const { state, respond } = fakeMoodleCourse();
    const refusing = fakeSchoolLogin({ studentIds: [] });
    let refuses = false;
    let reads = 0;
    let passwordPosts = 0;
    schoolHandler.respond = (request, response) => {
      const url = new URL(request.url ?? "/", "https://school");
      if (request.method === "POST" && url.pathname === "/account/login") passwordPosts++;
      if (url.searchParams.get("wsfunction") === "core_course_get_contents") reads++;
      return refuses && !url.pathname.startsWith("/webservice/") ? refusing(request, response) : respond(request, response);
    };
    backendHandler.respond = fakeTeachingTerm;
    await withDesktop(async desktop => {
      const page = await desktop.firstWindow();
      const panel = await openCourse(page);
      const files = () => panel.getByRole("button", { name: /Materials 1/ });
      await files().click();
      await expect(panel).toContainText("Section 1");
      refuses = true;
      state.token = "expired-session-replacement";
      passwordPosts = 0;
      await page.keyboard.press("Control+r");
      // The refused sign-in posts the saved password once and starts the wait; with none saved, nothing goes.
      await expect(panel.locator(".moodle-refresh-note button")).toBeVisible();
      const posts = passwordPosts;
      expect(posts).toBe(message ? 0 : 1);
      await page.keyboard.press("Escape");
      await page.clock.fastForward(300_000);
      // Let the course's own scheduled update finish.
      await page.waitForTimeout(1000);
      const before = reads;
      await files().click();
      await expect.poll(() => reads).toBeGreaterThan(before);
      // Long enough for a password post to have reached the school.
      await page.waitForTimeout(1000);
      expect(passwordPosts).toBe(posts);
      await expect(panel).toContainText("Section 1");
    }, testInfo, { ...desktopOptions, testKeystore: keystore, mainClockStartsAt: Date.now() });
  });
}

// Settings offers no "Sign in again" while a saved password can sign in by itself, so the course keeps
// its own way back for a school that goes on refusing the token a renewal brings.
test("with a saved password that works, an expired course still has a way to sign in again", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  const { respond } = fakeMoodleCourse();
  let refusing = false;
  schoolHandler.respond = (request, response) =>
    refusing && request.url?.includes("wsfunction=core_course_get_contents")
      ? response.end(JSON.stringify({ errorcode: "invalidtoken" })) : respond(request, response);
  backendHandler.respond = fakeTeachingTerm;
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    const panel = await openCourse(page);
    await panel.getByRole("button", { name: /Materials 1/ }).click();
    await expect(panel).toContainText("Section 1");
    await page.keyboard.press("Escape");
    // The course stops taking the tokens the school hands out, renewed ones too.
    refusing = true;
    await page.keyboard.press("Escape");
    // Like Mac, only an out-of-date copy is read again, which is what finds the sign-in expired.
    await page.clock.fastForward(300_000);
    await page.getByRole("button", { name: /^Networks/ }).first().click();
    await expect(panel.getByRole("alert")).toContainText("Session expired");
    const settings = await openSettings(desktop, page, "account");
    await expect(settings.getByRole("button", { name: "Sign in again" })).toHaveCount(0);
    await settings.close();
    await panel.getByRole("button", { name: "Sign in again" }).click();
    await expect(await loginScreen(page)).toBeVisible();
    refusing = false;
    await signInToSchool(page);
    await expect(await loginScreen(page)).toHaveCount(0);
    await page.getByRole("button", { name: /^Networks/ }).first().click();
    await panel.getByRole("button", { name: /Materials 1/ }).click();
    await expect(panel).toContainText("Section 1");
    await expect(panel.getByRole("alert")).toHaveCount(0);
  }, testInfo, { ...desktopOptions, testKeystore: "available" });
});

test("a page whose expired token's sign-in is refused without naming the password says the automatic sign-in failed", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  const course = fakeMoodleCourse();
  let refusing = false;
  schoolHandler.respond = (request, response) => {
    if (refusing && request.method === "POST" && request.url?.startsWith("/account/login")) {
      request.resume();
      return response.writeHead(200, { "content-type": "text/html; charset=utf-8" })
        .end('<p class="validation-summary-errors">Something went wrong</p>');
    }
    return course.respond(request, response);
  };
  backendHandler.respond = fakeTeachingTerm;
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    const panel = await openCourse(page);
    await panel.getByRole("button", { name: /Forums 2/ }).click();
    await expect(panel.getByRole("button", { name: /Lab forum/ })).toBeVisible();
    refusing = true;
    course.state.token = "fixture-replacement-token";
    await panel.getByRole("button", { name: /Lab forum/ }).click();
    await expect(panel.getByRole("alert")).toHaveText("Auto sign-in failed");
  }, testInfo, { ...desktopOptions, testKeystore: "available" });
});
