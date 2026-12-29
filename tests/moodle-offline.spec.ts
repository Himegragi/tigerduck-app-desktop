import { glob, readFile } from "node:fs/promises";
import type { RequestListener } from "node:http";
import type { Page } from "@playwright/test";
import { desktopProfilePath, withDesktop } from "./fixtures/electron";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { fakeStudentId } from "./fixtures/school-login";
import { openSettings, signOutInSettings } from "./fixtures/settings";
import { loginScreen, signInToSchool } from "./fixtures/sign-in";
import { fakeTimetable } from "./fixtures/timetable";

test.use({ systemLanguages: ["en-US"] });

async function openNetworks(page: Page) {
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  return page.getByRole("dialog", { name: "Networks" });
}

function networksSchool(instructions = "Lab instructions") {
  const roster = fakeTimetable("Networks", {
    term: "1142", courseNo: "CS200001",
    extraCourses: [{ courseNo: "CS100001", courseName: "Algorithms", node: "T1", room: "TR-101" }],
  });
  const moodle = fakeAssignmentSchool({ extraAlgorithmAssignments: [
    { id: 12, cmid: 1012, name: "Read-only instructions", duedate: 0, nosubmissions: 1 },
  ], extraNetworkAssignments: [
    { id: 32, cmid: 4032, name: instructions, duedate: 0, nosubmissions: 1 },
  ] });
  const school: RequestListener = (request, response) =>
    request.url?.startsWith("/webservice/") ? moodle(request, response) : roster(request, response);
  return school;
}

test("the full Moodle assignment page survives an offline restart", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  schoolHandler.respond = networksSchool();
  backendHandler.respond = fakeTeachingTerm;
  async function readAssignments(page: Page, online: boolean) {
    const course = await openNetworks(page);
    const entry = course.getByRole("button", { name: "Assignments 2" });
    await expect(entry).toBeVisible();
    await entry.click();
    const list = page.getByRole("dialog", { name: "Assignments" });
    if (online) {
      await expect(list.getByRole("button", { name: /^Lab instructions/ })).toBeVisible();
      schoolHandler.respond = networksSchool("Revised lab instructions");
      await page.keyboard.press("Control+r");
    }
    await expect(list.getByRole("button", { name: /^Revised lab instructions/ })).toBeVisible();
    await expect(list.getByRole("button", { name: /^Group network report/ })).toContainText(/Submitted/i);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /^Algorithms/ }).first().click();
    await page.getByRole("dialog", { name: "Algorithms" }).getByRole("button", { name: "Assignments 2" }).click();
    await expect(list.getByRole("button", { name: /^Read-only instructions/ })).toBeVisible();
    await expect(list.getByRole("button", { name: /^Lab instructions/ })).toHaveCount(0);
  }
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await signInToSchool(page);
    await readAssignments(page, true);
  }, testInfo, { ...desktopOptions, testKeystore: "available" });
  schoolHandler.respond = backendHandler.respond = request => request.destroy();
  await withDesktop(async desktop => {
    await readAssignments(await desktop.firstWindow(), false);
  }, testInfo, { ...desktopOptions, testKeystore: "available" });
});

for (const action of ["sign out", "change account"] as const) {
  test(`${action} deletes the previous student's saved Moodle page`, async ({
    desktopOptions, schoolHandler, backendHandler,
  }, testInfo) => {
    schoolHandler.respond = networksSchool();
    backendHandler.respond = fakeTeachingTerm;
    // Inspect the profile for the private read-only title, independent of the cache file name.
    async function retainsInstructions() {
      const root = desktopProfilePath(testInfo);
      for await (const file of glob("feature-cache/**/*.json", { cwd: root })) {
        if ((await readFile(desktopProfilePath(testInfo, file), "utf8")).includes("Lab instructions")) return true;
      }
      return false;
    }
    await withDesktop(async desktop => {
      const page = await desktop.firstWindow();
      await signInToSchool(page);
      const course = await openNetworks(page);
      await course.getByRole("button", { name: "Assignments 2" }).click();
      await expect(page.getByRole("button", { name: /^Lab instructions/ })).toBeVisible();
      expect(await retainsInstructions()).toBe(true);
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      if (action === "sign out") {
        await signOutInSettings(desktop, page);
        await expect(await loginScreen(page)).toBeVisible();
      } else {
        const nextId = "OTHER-STUDENT";
        schoolHandler.respond = fakeTimetable("Second student's course", {
          term: "1142", courseNo: "CS200001",
          selectionCookie: "selection=renewed", studentIds: [fakeStudentId, nextId],
        });
        await page.getByRole("button", { name: "Refresh", exact: true }).click();
        await page.getByRole("button", { name: "Sign in again", exact: true }).click();
        await signInToSchool(page, { studentId: nextId });
        await page.getByRole("button", { name: /^Second student's course/ }).first().click();
        const second = page.getByRole("dialog", { name: "Second student's course" });
        await expect(second).toBeVisible();
        await expect(second.getByRole("button", { name: /^Assignments/ })).toHaveCount(0);
        await expect(second).not.toContainText("Lab instructions");
      }
      expect(await retainsInstructions()).toBe(false);
    }, testInfo, { ...desktopOptions, testKeystore: "unavailable" });
  });
}

test("Other settings measures and clears Moodle data across an offline restart", async ({
  desktopOptions, schoolHandler, backendHandler,
}, testInfo) => {
  schoolHandler.respond = networksSchool();
  backendHandler.respond = fakeTeachingTerm;
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await signInToSchool(page);
    const course = await openNetworks(page);
    await course.getByRole("button", { name: "Assignments 2" }).click();
    await expect(page.getByRole("button", { name: /^Lab instructions/ })).toBeVisible();
    schoolHandler.respond = backendHandler.respond = request => request.destroy();
    const settings = await openSettings(desktop, page, "other");
    const cache = settings.getByRole("region", { name: "Moodle materials" });
    const clear = cache.getByRole("button", { name: "Clear cache" });
    await expect(clear).toBeEnabled();
    await expect(cache.getByRole("status")).toHaveText(/[1-9]/);
    await clear.click();
    await expect(cache.getByRole("status")).toHaveText(/^0 (?:B|bytes?)$/);
    await expect(clear).toBeDisabled();
  }, testInfo, { ...desktopOptions, testKeystore: "available" });
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    const course = await openNetworks(page);
    const settings = await openSettings(desktop, page, "other");
    await expect(settings.getByRole("region", { name: "Moodle materials" }).getByRole("status")).toHaveText(/^0 (?:B|bytes?)$/);
    await expect(course.getByRole("button", { name: /^Assignments/ })).toHaveCount(0);
  }, testInfo, { ...desktopOptions, testKeystore: "available" });
});
