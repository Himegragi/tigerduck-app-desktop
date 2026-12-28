import type { Page } from "@playwright/test";
import { assignmentRow } from "./fixtures/home-assignments";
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

test("each page lists the servers it depends on, in the Mac app's order", async ({ page, backendHandler }) => {
  test.slow(); // Over 10 seconds of real time even on an idle computer.
  backendHandler.respond = fakeEmptyTigerSync({ failure: 500 }, fakeTeachingTerm);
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
  test.slow(); // Over 10 seconds of real time even on an idle computer.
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
  test.slow(); // Over 10 seconds of real time even on an idle computer.
  await signIn(page);
  await expect(assignmentRow(page, "Graph traversal")).toBeVisible();
  await expect(page.getByRole("button", { name: "Refresh", exact: true })).toBeEnabled();

  schoolHandler.respond = (request) => request.socket.destroy();
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.getByRole("button", { name: "Sync status" })).toHaveAccessibleDescription("Failed", { timeout: 15_000 });
  const details = await openDetails(page);
  await expect.poll(() => rows(page)).toEqual(["Moodle: Failed", "TigerSync: OK", "Last updated: Just now"]);
  await expect(details.getByText("Unable to connect. Please check your network connection.", { exact: true }))
    .toBeVisible();
});

test("with TigerSync off, a reachable TigerSync server reads Minimal until TigerSync is turned on", async ({
  desktop, page, schoolHandler,
}) => {
  test.slow(); // Over 10 seconds of real time even on an idle computer.
  const login = await loginScreen(page);
  await login.getByRole("switch", { name: "Enable TigerSync", exact: true }).click();
  await signIn(page);
  await expect(assignmentRow(page, "Graph traversal")).toBeVisible();
  await expect(page.getByRole("button", { name: "Refresh", exact: true })).toBeEnabled();
  const school = fakeAssignmentSchool();
  schoolHandler.respond = (request, response) => {
    if (request.url?.startsWith("/webservice/rest/server.php")) return request.socket.destroy();
    return school(request, response);
  };
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await openDetails(page);
  await expect.poll(() => rows(page)).toEqual(["Moodle: Failed", "TigerSync: Minimal", "Last updated: Just now"]);
  await page.keyboard.press("Escape");

  const settings = await openSettings(desktop, page, "tigersync");
  await settings.getByRole("switch", { name: "Sync course information" }).click();
  await expect(settings.getByRole("switch", { name: "Sync course information" })).toBeChecked();
  await page.bringToFront();
  await openDetails(page);
  await expect.poll(() => rows(page)).toEqual(["Moodle: Failed", "TigerSync: OK", "Last updated: Just now"]);
});

test("Announcements has no status control with a reachable TigerSync server in either sync mode", async ({
  desktop, page,
}) => {
  const login = await loginScreen(page);
  await login.getByRole("switch", { name: "Enable TigerSync", exact: true }).click();
  await signIn(page);
  const status = page.getByRole("button", { name: "Sync status" });
  await expect(assignmentRow(page, "Graph traversal")).toBeVisible();

  await page.getByRole("navigation").getByRole("button", { name: "Announcements", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Announcements");
  await expect(status).toHaveCount(0);

  const settings = await openSettings(desktop, page, "tigersync");
  await settings.getByRole("switch", { name: "Sync course information" }).click();
  await expect(settings.getByRole("switch", { name: "Sync course information" })).toBeChecked();
  await page.bringToFront();
  await expect(status).toHaveCount(0);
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

test("the last update ages while the details stay open", async ({ page, backendHandler }) => {
  backendHandler.respond = fakeEmptyTigerSync({ failure: 403 }, fakeTeachingTerm);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.clock.install();
  await signIn(page);
  const button = page.getByRole("button", { name: "Sync status" });
  await expect(button).toHaveAccessibleDescription("Failed");
  await page.clock.runFor(1000);
  await expect(button).toHaveCSS("opacity", "0.5");
  const details = await openDetails(page);
  await expect(button).toHaveCSS("opacity", "1");
  await expect(details.getByRole("definition").last()).toHaveText("Just now");
  await page.clock.runFor(2 * 60_000);
  await expect(details.getByRole("definition").last()).toHaveText("2 min ago");
  await page.clock.runFor(3 * 60 * 60_000);
  await expect(details.getByRole("definition").last()).toHaveText("3 h ago");
});
