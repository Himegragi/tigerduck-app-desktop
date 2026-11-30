import { glob, readFile } from "node:fs/promises";
import type { RequestListener } from "node:http";
import type { Page } from "@playwright/test";
import { desktopProfilePath, withDesktop } from "./fixtures/electron";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { fakeStudentId } from "./fixtures/school-login";
import { signOutInSettings } from "./fixtures/settings";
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
  const moodle = fakeAssignmentSchool({ extraNetworkAssignments: [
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
  }, testInfo, desktopOptions);
  schoolHandler.respond = backendHandler.respond = request => request.destroy();
  await withDesktop(async desktop => {
    await readAssignments(await desktop.firstWindow(), false);
  }, testInfo, desktopOptions);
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
          selectionCookie: "selection=renewed", studentIds: [fakeStudentId, nextId],
        });
        await page.getByRole("button", { name: "Refresh", exact: true }).click();
        await page.getByRole("button", { name: "Sign in again", exact: true }).click();
        await signInToSchool(page, { studentId: nextId });
        await expect(page.getByRole("button", { name: /^Second student's course/ }).first()).toBeVisible();
      }
      expect(await retainsInstructions()).toBe(false);
    }, testInfo, { ...desktopOptions, testKeystore: "unavailable" });
  });
}
