import type { Page } from "@playwright/test";
import { withDesktop } from "./fixtures/electron";
import { advanceMainClock } from "./fixtures/main-clock";
import { fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { fakeMoodleCourse } from "./fixtures/moodle-course";
import { expect, test } from "./fixtures/network";
import { fakeSchoolLogin } from "./fixtures/school-login";
import { signOutInSettings } from "./fixtures/settings";
import { loginScreen, signInToSchool } from "./fixtures/sign-in";

test.use({ systemLanguages: ["en-US"] });

async function openNetworks(page: Page) {
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  return page.getByRole("dialog", { name: "Networks" });
}

/** Ages what the last launch saved, so that the course reads Moodle again instead of showing it. */
async function outOfDate(page: Page) {
  await expect(page.getByRole("navigation")).toBeVisible();
  await page.clock.install();
  await page.clock.fastForward(300_000);
  return page;
}

function countedSchool(studentId?: string) {
  const course = fakeMoodleCourse();
  const signIn = studentId && fakeSchoolLogin({ studentIds: [studentId] });
  const posts = { school: 0, moodle: 0 };
  const respond: typeof course.respond = (request, response) => {
    const url = new URL(request.url ?? "/", "https://school");
    if (request.method === "POST" && url.pathname === "/account/login") {
      if (url.searchParams.get("service") === "moodle") posts.moodle += 1;
      else posts.school += 1;
      if (signIn) return signIn(request, response);
    }
    return course.respond(request, response);
  };
  return { ...course, posts, respond };
}

test("reopening with a valid Moodle sign-in loads the course without another Moodle password post", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  const course = countedSchool();
  schoolHandler.respond = course.respond;
  backendHandler.respond = fakeTeachingTerm;
  const options = { ...desktopOptions, testKeystore: "available" as const };
  await withDesktop(async (desktop) => {
    await expect(await signInToSchool(await desktop.firstWindow())).toHaveCount(0);
  }, testInfo, options);
  expect(course.posts.moodle).toBe(1);

  course.state.revision = 2;
  await withDesktop(async (desktop) => {
    const panel = await openNetworks(await desktop.firstWindow());
    await expect(panel.getByText("Overview 2", { exact: true }).filter({ visible: true })).toBeVisible();
    expect(course.posts).toEqual({ school: 2, moodle: 1 });
  }, testInfo, options);
});

test("a Moodle renewal finishing after sign-out cannot replace the next student's saved sign-in", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  const first = countedSchool();
  const otherStudent = "FIXTURE-OTHER";
  const second = countedSchool(otherStudent);
  second.state.token = "fixture-other-token";
  second.state.revision = 2;
  const waiting = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const answered = Promise.withResolvers<void>();
  let active = first;
  let holdReplacement = false;
  schoolHandler.respond = (request, response) => {
    if (holdReplacement && request.url === "/mobile-result") {
      holdReplacement = false;
      // Sign-out hangs up on the departing renewal, so the answer is over without being sent.
      response.once("close", answered.resolve);
      waiting.resolve();
      void release.promise.then(() => first.respond(request, response));
      return;
    }
    return active.respond(request, response);
  };
  backendHandler.respond = fakeTeachingTerm;
  const options = { ...desktopOptions, testKeystore: "available" as const };

  await withDesktop(async (desktop) => {
    await expect(await signInToSchool(await desktop.firstWindow())).toHaveCount(0);
  }, testInfo, options);

  first.state.token = "fixture-departing-replacement";
  holdReplacement = true;
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    try {
      await openNetworks(page);
      await waiting.promise;
      expect(first.posts.moodle).toBe(2);
      await page.keyboard.press("Escape");
      await signOutInSettings(desktop, page);
      await expect(await loginScreen(page)).toBeVisible();

      active = second;
      await expect(await signInToSchool(page, { studentId: otherStudent })).toHaveCount(0);
      expect(second.posts.moodle).toBe(1);
    } finally {
      release.resolve();
    }
    await answered.promise;
    const panel = await openNetworks(page);
    await expect(panel.getByText("Overview 2", { exact: true }).filter({ visible: true })).toBeVisible();
  }, testInfo, options);

  second.state.revision = 3;
  await withDesktop(async (desktop) => {
    const panel = await openNetworks(await outOfDate(await desktop.firstWindow()));
    await expect(panel.getByText("Overview 3", { exact: true }).filter({ visible: true })).toBeVisible();
    expect(second.posts).toEqual({ school: 2, moodle: 1 });
  }, testInfo, options);
});

test("reopening after Moodle rejects a saved token reuses the replacement on the next launch", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  const course = countedSchool();
  schoolHandler.respond = course.respond;
  backendHandler.respond = fakeTeachingTerm;
  const options = { ...desktopOptions, testKeystore: "available" as const };
  await withDesktop(async (desktop) => {
    await expect(await signInToSchool(await desktop.firstWindow())).toHaveCount(0);
  }, testInfo, options);

  course.state.token = "fixture-replacement-token";
  course.state.revision = 2;
  await withDesktop(async (desktop) => {
    const panel = await openNetworks(await desktop.firstWindow());
    await expect(panel.getByText("Overview 2", { exact: true }).filter({ visible: true })).toBeVisible();
    expect(course.posts.moodle).toBe(2);
  }, testInfo, options);

  course.state.revision = 3;
  await withDesktop(async (desktop) => {
    const panel = await openNetworks(await outOfDate(await desktop.firstWindow()));
    await expect(panel.getByText("Overview 3", { exact: true }).filter({ visible: true })).toBeVisible();
    expect(course.posts.moodle).toBe(2);
  }, testInfo, options);
});

test("a malformed Moodle renewal pauses password posts for five minutes", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  const course = countedSchool();
  let malformed = false;
  schoolHandler.respond = (request, response) => {
    if (malformed && request.url === "/mobile-result") {
      return response.writeHead(200, { "content-type": "text/html" }).end("<p>Unavailable</p>");
    }
    return course.respond(request, response);
  };
  backendHandler.respond = fakeTeachingTerm;

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(await signInToSchool(page)).toHaveCount(0);
    const panel = await openNetworks(page);
    await panel.getByRole("button", { name: "Grades 1", exact: true }).click();
    const grades = page.getByRole("dialog", { name: "Moodle Grades" });
    await expect(grades.getByText("Quiz 1", { exact: true })).toBeVisible();
    expect(course.posts).toEqual({ school: 1, moodle: 1 });

    malformed = true;
    course.state.token = "fixture-replacement-token";
    course.state.revision = 2;
    await page.keyboard.press("Control+r");
    await expect(grades.locator(".moodle-refresh-note button")).toHaveText("Couldn't refresh");
    await expect(grades.getByText("Quiz 1", { exact: true })).toBeVisible();
    expect(course.posts).toEqual({ school: 1, moodle: 2 });

    await advanceMainClock(desktop, 299_999);
    await page.keyboard.press("Escape");
    await panel.getByRole("button", { name: "Members 1", exact: true }).click();
    const members = page.getByRole("dialog", { name: "Members" });
    const firstStudent = members.getByRole("button", { name: /^Student 1\b/ });
    await expect(firstStudent).toBeVisible();
    await page.keyboard.press("Control+r");
    await expect(members.locator(".moodle-refresh-note button")).toHaveText("Couldn't refresh");
    await expect(firstStudent).toBeVisible();
    expect(course.posts).toEqual({ school: 1, moodle: 2 });

    malformed = false;
    await advanceMainClock(desktop, 1);
    await page.keyboard.press("Control+r");
    await expect(members.getByRole("button", { name: /^Student 2\b/ })).toBeVisible();
    await expect(members.getByRole("alert")).toHaveCount(0);
    expect(course.posts).toEqual({ school: 1, moodle: 3 });
  }, testInfo, {
    ...desktopOptions, testKeystore: "available", mainClockStartsAt: Date.parse("2026-03-02T09:00:00+08:00"),
  });
});

test("a disconnected Moodle renewal can recover without waiting", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  const course = countedSchool();
  let disconnected = false;
  schoolHandler.respond = (request, response) => {
    if (disconnected && request.url === "/mobile-result") return request.socket.destroy();
    return course.respond(request, response);
  };
  backendHandler.respond = fakeTeachingTerm;

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(await signInToSchool(page)).toHaveCount(0);
    const panel = await openNetworks(page);
    await panel.getByRole("button", { name: "Grades 1", exact: true }).click();
    const grades = page.getByRole("dialog", { name: "Moodle Grades" });
    await expect(grades.getByText("Quiz 1", { exact: true })).toBeVisible();
    expect(course.posts).toEqual({ school: 1, moodle: 1 });

    course.state.token = "fixture-replacement-token";
    course.state.revision = 2;
    disconnected = true;
    await page.keyboard.press("Control+r");
    await expect(grades.locator(".moodle-refresh-note button")).toHaveText("Unable to connect. Please check your network connection.");
    await expect(grades.getByText("Quiz 1", { exact: true })).toBeVisible();
    expect(course.posts).toEqual({ school: 1, moodle: 2 });

    disconnected = false;
    await page.keyboard.press("Control+r");
    await expect(grades.getByText("Quiz 2", { exact: true })).toBeVisible();
    await expect(grades.getByRole("alert")).toHaveCount(0);
    expect(course.posts).toEqual({ school: 1, moodle: 3 });
  }, testInfo, {
    ...desktopOptions, testKeystore: "available", mainClockStartsAt: Date.parse("2026-03-02T09:00:00+08:00"),
  });
});
