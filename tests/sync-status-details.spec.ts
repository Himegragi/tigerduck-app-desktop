import type { Page } from "@playwright/test";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { loginScreen, signInToSchool } from "./fixtures/sign-in";
import { openSettings } from "./fixtures/settings";
import { fakeEmptyTigerSync } from "./fixtures/tigersync";

// The Mac app's SyncStatusDetails: a row per server the page depends on, one "Last updated" row and,
// when the network is unavailable, one red line.

test.use({ systemLanguages: ["en-US"] });

test.beforeEach(({ backendHandler, schoolHandler }) => {
  schoolHandler.respond = fakeAssignmentSchool();
  backendHandler.respond = fakeEmptyTigerSync({}, fakeTeachingTerm);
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

test("each page lists the servers it depends on, in the Mac app's order", async ({ page }) => {
  await signIn(page);
  const navigation = page.getByRole("navigation");
  for (const [name, servers] of [
    ["Class table", ["Course selection", "Grade system", "Moodle", "TigerSync"]],
    ["Calendar", ["Moodle", "Course selection", "TigerSync"]],
    ["Announcements", ["TigerSync"]],
  ] as const) {
    await navigation.getByRole("button", { name, exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
    const details = await openDetails(page);
    await expect(details.getByRole("term")).toHaveText([...servers, "Last updated"]);
    await page.keyboard.press("Escape");
  }
});

test("a failing TigerSync server reads Failed while Moodle stays OK", async ({ page, backendHandler }) => {
  backendHandler.respond = fakeEmptyTigerSync({ failure: 500 }, fakeTeachingTerm);
  await signIn(page);
  await expect(page.getByRole("button", { name: "Sync status" })).toHaveAccessibleDescription("Failed", { timeout: 15_000 });
  const details = await openDetails(page);
  await expect.poll(() => rows(page)).toEqual(["Moodle: OK", "TigerSync: Failed", "Last updated: Just now"]);
  await expect(details.getByText("Unable to connect. Please check your network connection.")).toHaveCount(0);
});

test("without a network the failed server reads Failed above one red line, keeping the last update", async ({
  page, schoolHandler,
}) => {
  await signIn(page);
  // The dot reads OK once any server succeeds, so TigerSync alone can turn it OK before Moodle's first
  // refresh. Wait for Moodle's own success: only then is there a last update to keep.
  await openDetails(page);
  await expect.poll(() => rows(page)).toEqual(["Moodle: OK", "TigerSync: OK", "Last updated: Just now"]);
  await page.keyboard.press("Escape");

  schoolHandler.respond = (request) => request.socket.destroy();
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.getByRole("button", { name: "Sync status" })).toHaveAccessibleDescription("Failed", { timeout: 15_000 });
  const details = await openDetails(page);
  await expect.poll(() => rows(page)).toEqual(["Moodle: Failed", "TigerSync: OK", "Last updated: Just now"]);
  await expect(details.getByText("Unable to connect. Please check your network connection.", { exact: true }))
    .toBeVisible();
});

test("with TigerSync off, a reachable TigerSync server reads Minimal until TigerSync is turned on", async ({
  desktop, page,
}) => {
  const login = await loginScreen(page);
  await login.getByRole("switch", { name: "Enable TigerSync", exact: true }).click();
  await signIn(page);
  await expect(page.getByRole("button", { name: "Sync status" })).toHaveAccessibleDescription("OK");
  await openDetails(page);
  await expect.poll(() => rows(page)).toEqual(["Moodle: OK", "TigerSync: Minimal", "Last updated: Just now"]);
  await page.keyboard.press("Escape");

  const settings = await openSettings(desktop, page, "tigersync");
  await settings.getByRole("switch", { name: "Sync course information" }).click();
  await expect(settings.getByRole("switch", { name: "Sync course information" })).toBeChecked();
  await page.bringToFront();
  await openDetails(page);
  await expect.poll(() => rows(page)).toEqual(["Moodle: OK", "TigerSync: OK", "Last updated: Just now"]);
});

test("with TigerSync off, Announcements' dot reads Minimal like its only row until TigerSync is turned on", async ({
  desktop, page,
}) => {
  const login = await loginScreen(page);
  await login.getByRole("switch", { name: "Enable TigerSync", exact: true }).click();
  await signIn(page);
  const status = page.getByRole("button", { name: "Sync status" });
  // Home also lists Moodle, so its dot keeps the summary.
  await expect(status).toHaveAccessibleDescription("OK");

  await page.getByRole("navigation").getByRole("button", { name: "Announcements", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Announcements");
  await expect(status).toHaveAccessibleDescription("Minimal");
  await openDetails(page);
  await expect.poll(() => rows(page)).toEqual(["TigerSync: Minimal", "Last updated: Never updated"]);
  await page.keyboard.press("Escape");

  const settings = await openSettings(desktop, page, "tigersync");
  await settings.getByRole("switch", { name: "Sync course information" }).click();
  await expect(settings.getByRole("switch", { name: "Sync course information" })).toBeChecked();
  await page.bringToFront();
  await expect(status).toHaveAccessibleDescription("OK");
});

test("with TigerSync off, an unreachable TigerSync server still reads Failed", async ({ page, backendHandler }) => {
  const backend = fakeEmptyTigerSync({}, fakeTeachingTerm);
  backendHandler.respond = (request, response) => {
    if (request.url?.endsWith("/preferences")) return response.writeHead(500).end();
    return backend(request, response);
  };
  const login = await loginScreen(page);
  await login.getByRole("switch", { name: "Enable TigerSync", exact: true }).click();
  await signIn(page);
  await expect(page.getByRole("button", { name: "Sync status" })).toHaveAccessibleDescription("Failed");
  await openDetails(page);
  await expect.poll(() => rows(page)).toEqual(["Moodle: OK", "TigerSync: Failed", "Last updated: Just now"]);
});

test("the last update ages while the details stay open", async ({ page }) => {
  await page.clock.install();
  await signIn(page);
  await expect(page.getByRole("button", { name: "Sync status" })).toHaveAccessibleDescription("OK");
  const details = await openDetails(page);
  await expect(details.getByRole("definition").last()).toHaveText("Just now");
  await page.clock.runFor(2 * 60_000);
  await expect(details.getByRole("definition").last()).toHaveText("2 min ago");
  await page.clock.runFor(3 * 60 * 60_000);
  await expect(details.getByRole("definition").last()).toHaveText("3 h ago");
});
