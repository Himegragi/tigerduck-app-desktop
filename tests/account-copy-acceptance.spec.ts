import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { desktopProfilePath, withDesktop } from "./fixtures/electron";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { signOutButton } from "./fixtures/settings";
import { signInToSchool } from "./fixtures/sign-in";
import { fakeEmptyTigerSync } from "./fixtures/tigersync";
import { fakeTimetable } from "./fixtures/timetable";

async function capture(page: Page, filename: string) {
  const output = process.env.TIGERDUCK_253_EVIDENCE;
  if (output) {
    await mkdir(output, { recursive: true });
    await page.screenshot({ path: join(output, filename), animations: "disabled" });
  }
}

for (const [locale, passwordNotice, signOutNotice] of [
  ["en", "This computer can’t securely save your school password. You’ll need to enter it again when your school sign-in expires.",
    "Sign-out couldn’t be completed. Try again."],
  ["zh-Hant", "這台電腦無法安全保存你的學校密碼。學校登入過期時，你需要重新輸入密碼。",
    "未能完成登出，請再試一次。"],
] as const) {
  test.describe(`account notices (${locale})`, () => {
    test.use({ systemLanguages: [locale] });

    test("explains unavailable password storage and a failed sign-out", async ({
      desktopOptions, schoolHandler, backendHandler,
    }, testInfo) => {
      const school = fakeTimetable("Networks", {
        term: "1142", courseNo: "CS200001", language: locale === "en" ? "en" : "zh",
      });
      const moodle = fakeAssignmentSchool({ graphDueAt: Math.floor(Date.now() / 1000) + 172_800 });
      schoolHandler.respond = (req, res) => req.url?.startsWith("/webservice/") ? moodle(req, res) : school(req, res);
      backendHandler.respond = fakeEmptyTigerSync({}, fakeTeachingTerm);
      await withDesktop(async (desktop) => {
        const page = await desktop.firstWindow();
        await expect(await signInToSchool(page)).toHaveCount(0);
        await expect(page.getByText(passwordNotice, { exact: true })).toBeVisible();
        await expect.poll(() => page.evaluate(async () => (await window.tigerDuck.getSyncStatus()).device.registered)).toBe(true);
        await expect(page.getByText("Graph traversal", { exact: true })).toBeVisible();
        await expect.poll(() => page.evaluate(() => window.tigerDuck.getCachedTimetable())).toBeDefined();
        await capture(page, `password-storage-${locale}.png`);

        // A directory at the cache file path makes local sign-out cleanup fail.
        await mkdir(desktopProfilePath(testInfo, "bulletin-read-ids.json"), { recursive: true });
        const button = await signOutButton(desktop, page);
        const settings = button.page();
        await button.click();
        await expect(settings.getByRole("alert")).toHaveText(signOutNotice);
        await capture(settings, `sign-out-failed-${locale}.png`);
      }, testInfo, { ...desktopOptions, testKeystore: "unavailable" });
    });
  });
}
