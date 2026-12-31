import { stat } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { desktopProfilePath, withDesktop } from "./fixtures/electron";
import { fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { fakeMoodleCourse } from "./fixtures/moodle-course";
import { expect, test } from "./fixtures/network";
import { signInToSchool } from "./fixtures/sign-in";

test.use({ systemLanguages: ["en-US"] });

const entries = [
  { page: "Summary", path: [], text: "Overview" },
  { page: "Materials", path: [/Materials 1/], text: "Section" },
  { page: "Grades", path: [/Grades 1/], text: "Quiz" },
  { page: "Members", path: [/Members 1/], text: "Student" },
  // The profile's own read. The groups also come with the member list, before that read ends.
  { page: "Member profile", path: [/Members 1/, /Student/], text: "Shared course" },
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

for (const entry of entries) {
  test(`${entry.page} refreshes on schedule, renews an expired token, and survives an offline restart`, async ({
    desktopOptions, schoolHandler, backendHandler,
  }, testInfo) => {
    const { state, respond } = fakeMoodleCourse();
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
      // As on Mac: the summary says why, a profile and an announcement say nothing, and the other pages
      // note the failed update over what they saved.
      if (["Member profile", "Article"].includes(entry.page)) await expect(panel.getByRole("alert")).toHaveCount(0);
      else {
        // A copy still fresh is not read again on opening, so the update is asked for.
        await (await desktop.firstWindow()).keyboard.press("Control+r");
        if (entry.page === "Summary") await expect(panel.getByRole("alert")).toBeVisible();
        else await expect(panel.locator(".moodle-refresh-note button"))
          .toHaveText("Unable to connect. Please check your network connection.");
      }
    }, testInfo, options);
  });

  test(`${entry.page} offers sign-in and retains content when renewal needs credentials`, async ({
    desktopOptions, schoolHandler, backendHandler,
  }, testInfo) => {
    const { state, respond } = fakeMoodleCourse();
    schoolHandler.respond = respond;
    backendHandler.respond = fakeTeachingTerm;
    const tokenFile = desktopProfilePath(testInfo, "moodle-token.json");
    await withDesktop(async desktop => {
      const page = await desktop.firstWindow();
      await signInToSchool(page);
      await course(page);
      const panel = page.getByRole("dialog");
      if (entry.page === "Summary") await panel.getByText("Course summary", { exact: true }).click();
      for (const name of entry.path) await panel.getByRole("button", { name }).click();
      await expect(panel).toContainText(`${entry.text} 1`);
      await expect(stat(tokenFile)).rejects.toMatchObject({ code: "ENOENT" });
      state.token = "expired-session-replacement";
      await page.keyboard.press("Control+r");
      if (entry.page !== "Summary") {
        // As on Mac, saved content gets a note for three seconds where it has one, and no lasting notice.
        const note = panel.locator(".moodle-refresh-note button");
        if (!["Member profile", "Article"].includes(entry.page)) await expect(note).toHaveText("Couldn't refresh");
        // Long enough for the refused answer to reach a page that says nothing about it.
        await page.waitForTimeout(1000);
        await expect(note).toHaveCount(0);
        await expect(panel.getByRole("alert")).toHaveCount(0);
        await expect(panel.getByRole("button", { name: "Retry" })).toHaveCount(0);
        await expect(panel).toContainText(`${entry.text} 1`);
        // The course itself keeps the way to sign in again.
        for (let depth = 0; depth < entry.path.length; depth++) await page.keyboard.press("Escape");
      }
      await expect(panel.getByRole("alert")).toContainText("Session expired");
      if (entry.page === "Summary") await expect(panel).toContainText(`${entry.text} 1`);
      await panel.getByRole("button", { name: "Sign in again" }).click();
      await expect(page.getByRole("textbox", { name: "Student ID" })).toBeVisible();
    }, testInfo, { ...desktopOptions, testKeystore: "unavailable" });
    await expect(stat(tokenFile)).rejects.toMatchObject({ code: "ENOENT" });
  });
}
