import type { Page, TestInfo } from "@playwright/test";
import type { RequestListener } from "node:http";
import { stat } from "node:fs/promises";
import { desktopProfilePath, withDesktop } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";
import { fakePassword, fakeStudentId, withFakeTigerDuckLogin } from "./fixtures/school-login";
import { loginScreen, signInToSchool } from "./fixtures/sign-in";
import { openCourseEditor, fakeTimetable } from "./fixtures/timetable";

test.use({ systemLanguages: ["en-US"] });

// Like MacLoginView, signing in as a student other than the signed-in one first asks, with the
// sign-out check's fixed sentence, when it would delete data not synced with TigerSync. Signing out
// forgets the student ID, so on the desktop app this happens only through "Sign in again", which
// keeps the expired account signed in while its sign-in screen is open.

const otherStudentId = "OTHER-STUDENT";
const courseOverridesFile = ["feature-cache", "personal", "timetable", "course-overrides.json"];

interface Scenario {
  page: Page;
  /** How many times the school has been sent a student ID and password. */
  passwordPosts: () => number;
}

interface ScenarioFixtures {
  backendHandler: { respond: RequestListener };
  backendOrigin: string;
  schoolHandler: { respond: RequestListener };
  schoolOrigin: string;
  systemLanguages: string[] | null;
}

/**
 * Signs in with TigerSync off, optionally renames a course (data TigerSync does not hold), then lets
 * course selection expire and opens "Sign in again". The keystore is unavailable, so the app cannot
 * renew the session on its own.
 */
async function signInAgain(
  { backendHandler, backendOrigin, schoolHandler, schoolOrigin, systemLanguages }: ScenarioFixtures,
  testInfo: TestInfo,
  { rename }: { rename: boolean },
  run: (scenario: Scenario) => Promise<void>,
) {
  let posts = 0;
  let school = fakeTimetable("Software Engineering");
  schoolHandler.respond = (request, response) => {
    if (request.method === "POST" && request.url?.startsWith("/account/login")) posts++;
    return school(request, response);
  };
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    const login = await loginScreen(page);
    await login.getByRole("switch", { name: "Enable TigerSync", exact: true }).uncheck();
    await expect(await signInToSchool(page)).toHaveCount(0);
    await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
    const table = page.getByRole("table", { name: "Class table" });
    if (rename) {
      await openCourseEditor(table.getByRole("button", { name: /^Software Engineering/ }).first());
      const editor = page.getByRole("dialog", { name: "Rename" });
      await editor.getByLabel("Course name").fill("Software Lab");
      await editor.getByRole("button", { name: "Save", exact: true }).click();
      await expect(table.getByRole("button", { name: /^Software Lab/ })).toHaveCount(3);
    } else {
      await expect(table.getByRole("button", { name: /^Software Engineering/ })).toHaveCount(3);
    }

    school = fakeTimetable("Software Engineering", {
      selectionCookie: "selection=renewed",
      studentIds: [fakeStudentId, otherStudentId],
    });
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    const prompt = page.getByRole("alert").filter({ hasText: "Session expired" });
    await prompt.getByRole("button", { name: "Sign in again", exact: true }).click();
    await expect((await loginScreen(page)).getByLabel("Student ID", { exact: true })).toHaveValue(fakeStudentId);
    await run({ page, passwordPosts: () => posts });
  }, testInfo, {
    systemLanguages,
    testEndpoints: { school: schoolOrigin, backend: backendOrigin },
    testKeystore: "unavailable",
  });
}

function changeAccountAlert(page: Page) {
  return page.getByRole("alertdialog", { name: "Change account", exact: true });
}

test("signing in again as another student asks first when unsynced edits would be deleted, and Cancel keeps the student", async ({
  backendHandler, backendOrigin, schoolHandler, schoolOrigin, systemLanguages,
}, testInfo) => {
  const fixtures = { backendHandler, backendOrigin, schoolHandler, schoolOrigin, systemLanguages };
  await signInAgain(fixtures, testInfo, { rename: true }, async ({ page, passwordPosts }) => {
    const postsBefore = passwordPosts();
    const login = await signInToSchool(page, { studentId: otherStudentId });
    const alert = changeAccountAlert(page);
    await expect(alert).toBeVisible();
    await expect(alert).toHaveAccessibleDescription("Data not synced with TigerSync will be deleted.");
    await expect(alert.getByRole("button")).toHaveText(["Cancel", "Change"]);

    await alert.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(alert).toHaveCount(0);
    await expect(login).toBeVisible();
    expect(passwordPosts()).toBe(postsBefore);

    // Escape cancels the alert alone, leaving the sign-in screen open as Cancel does.
    await login.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(alert).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(alert).toHaveCount(0);
    await expect(login).toBeVisible();
    expect(passwordPosts()).toBe(postsBefore);

    await login.getByRole("button", { name: "Back", exact: true }).click();
    const table = page.getByRole("table", { name: "Class table" });
    await expect(table.getByRole("button", { name: /^Software Lab/ })).toHaveCount(3);
    expect((await stat(desktopProfilePath(testInfo, ...courseOverridesFile))).isFile()).toBe(true);
  });
});

test("Change signs in as the other student and deletes the edits TigerSync did not hold", async ({
  backendHandler, backendOrigin, schoolHandler, schoolOrigin, systemLanguages,
}, testInfo) => {
  const fixtures = { backendHandler, backendOrigin, schoolHandler, schoolOrigin, systemLanguages };
  await signInAgain(fixtures, testInfo, { rename: true }, async ({ page }) => {
    const login = await signInToSchool(page, { studentId: otherStudentId });
    await changeAccountAlert(page).getByRole("button", { name: "Change", exact: true }).click();

    await expect(login).toHaveCount(0);
    const table = page.getByRole("table", { name: "Class table" });
    await expect(table.getByRole("button", { name: /^Software Engineering/ })).toHaveCount(3);
    await expect(table.getByRole("button", { name: /^Software Lab/ })).toHaveCount(0);
    await expect(stat(desktopProfilePath(testInfo, ...courseOverridesFile))).rejects.toMatchObject({ code: "ENOENT" });
  });
});

test("signing in again as the same student does not ask, however the student ID is typed", async ({
  backendHandler, backendOrigin, schoolHandler, schoolOrigin, systemLanguages,
}, testInfo) => {
  const fixtures = { backendHandler, backendOrigin, schoolHandler, schoolOrigin, systemLanguages };
  await signInAgain(fixtures, testInfo, { rename: true }, async ({ page }) => {
    const login = await signInToSchool(page, { studentId: ` ${fakeStudentId.toLowerCase()} ` });
    await expect(login).toHaveCount(0);
    await expect(changeAccountAlert(page)).toHaveCount(0);
    const table = page.getByRole("table", { name: "Class table" });
    await expect(table.getByRole("button", { name: /^Software Lab/ })).toHaveCount(3);
  });
});

test("signing in again as another student does not ask when nothing would be lost", async ({
  backendHandler, backendOrigin, schoolHandler, schoolOrigin, systemLanguages,
}, testInfo) => {
  const fixtures = { backendHandler, backendOrigin, schoolHandler, schoolOrigin, systemLanguages };
  await signInAgain(fixtures, testInfo, { rename: false }, async ({ page }) => {
    const login = await signInToSchool(page, { studentId: otherStudentId });
    await expect(login).toHaveCount(0);
    await expect(changeAccountAlert(page)).toHaveCount(0);
    const table = page.getByRole("table", { name: "Class table" });
    await expect(table.getByRole("button", { name: /^Software Engineering/ })).toHaveCount(3);
  });
});

test("a refused password after Change leaves the first student signed out, as the Mac app's sign-out runs first", async ({
  backendHandler, backendOrigin, schoolHandler, schoolOrigin, systemLanguages,
}, testInfo) => {
  const fixtures = { backendHandler, backendOrigin, schoolHandler, schoolOrigin, systemLanguages };
  await signInAgain(fixtures, testInfo, { rename: true }, async ({ page }) => {
    const login = await signInToSchool(page, { studentId: otherStudentId, password: `${fakePassword}wrong` });
    await changeAccountAlert(page).getByRole("button", { name: "Change", exact: true }).click();

    await expect(login.getByRole("alert")).toHaveText("Sign-in failed. Please verify your account and password.");
    await expect(stat(desktopProfilePath(testInfo, ...courseOverridesFile))).rejects.toMatchObject({ code: "ENOENT" });
    await login.getByRole("button", { name: "Back", exact: true }).click();
    await expect(await loginScreen(page)).toBeVisible();
    await expect((await loginScreen(page)).getByRole("button", { name: "Skip for now", exact: true })).toBeVisible();
  });
});
