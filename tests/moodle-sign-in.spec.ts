import type { Page } from "@playwright/test";
import { withDesktop } from "./fixtures/electron";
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
      response.once("finish", answered.resolve);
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
    const panel = await openNetworks(await desktop.firstWindow());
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
    const panel = await openNetworks(await desktop.firstWindow());
    await expect(panel.getByText("Overview 3", { exact: true }).filter({ visible: true })).toBeVisible();
    expect(course.posts.moodle).toBe(2);
  }, testInfo, options);
});
