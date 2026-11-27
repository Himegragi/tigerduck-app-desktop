import type { Page } from "@playwright/test";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { signInToSchool } from "./fixtures/sign-in";
import { fakeTigerSync } from "./fixtures/tigersync";

// The Mac app's SyncStatusDetails: a row per server the page depends on, one "Last updated" row and,
// when the network is unavailable, one red line.

test.use({ systemLanguages: ["en-US"] });

test.beforeEach(({ backendHandler, schoolHandler }) => {
  schoolHandler.respond = fakeAssignmentSchool();
  backendHandler.respond = fakeTigerSync({}, fakeTeachingTerm);
});

async function signIn(page: Page) {
  await expect(await signInToSchool(page)).toHaveCount(0);
}

async function openDetails(page: Page) {
  await page.getByRole("button", { name: "Sync status" }).click();
  const details = page.getByRole("group", { name: "Sync status" });
  await expect(details).toBeVisible();
  return details;
}

async function rows(page: Page) {
  const details = page.getByRole("group", { name: "Sync status" });
  const names = await details.getByRole("term").allTextContents();
  const texts = await details.getByRole("definition").allTextContents();
  return names.map((name, index) => `${name}: ${texts[index]}`);
}

test("Home lists Moodle and TigerSync, then when school data was last updated", async ({ page }) => {
  await signIn(page);
  await expect(page.getByRole("button", { name: "Sync status" })).toHaveAccessibleDescription("OK");
  await openDetails(page);
  await expect.poll(() => rows(page)).toEqual(["Moodle: OK", "TigerSync: OK", "Last updated: Just now"]);
});
