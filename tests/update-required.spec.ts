import type { Page } from "@playwright/test";
import type { ServerResponse } from "node:http";
import { skipStartupLogin } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";
import { fakePassword, fakeSchoolLogin, fakeStudentId, fakeTigerDuckSession } from "./fixtures/school-login";

test.use({ systemLanguages: ["en-US"] });

function respondJson(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
}

test("a retired app version asks the student to update from the TigerDuck website", async ({
  desktop, page, backendHandler,
}) => {
  backendHandler.respond = (_request, response) => respondJson(response, 410, {
    error: "app_version_retired",
    message: "This app version is no longer supported.",
  });
  await desktop.evaluate(({ shell }) => {
    shell.openExternal = async (url) => {
      Reflect.set(shell, "testBrowserNavigation", url);
    };
  });

  await skipStartupLogin(page, "Skip for now");
  const alert = page.getByRole("alertdialog", { name: "Update Required" });
  await expect(alert).toBeVisible({ timeout: 3000 });
  await expect(alert).toContainText(
    "This version of TigerDuck can no longer connect to the server. Update to the latest version to keep syncing.",
  );
  await alert.getByRole("button", { name: "Update", exact: true }).click();
  await expect.poll(() => desktop.evaluate(({ shell }) => Reflect.get(shell, "testBrowserNavigation")))
    .toBe("https://tigerduck.app");
  await expect(alert).toHaveCount(0);
});

test("only the main window asks to update, not the settings window", async ({ desktop, page, backendHandler }) => {
  backendHandler.respond = (_request, response) => respondJson(response, 410, {
    error: "app_version_retired",
    message: "This app version is no longer supported.",
  });

  await skipStartupLogin(page, "Skip for now");
  const alert = page.getByRole("alertdialog", { name: "Update Required" });
  await expect(alert).toBeVisible({ timeout: 3000 });

  const opened = desktop.waitForEvent("window");
  await page.keyboard.press("Control+Comma");
  const settings = await opened;
  await expect(settings.getByRole("tab", { name: "General" })).toHaveAttribute("aria-selected", "true");
  // Let the settings window learn the app needs an update and render once more before looking.
  expect(await settings.evaluate(() => window.tigerDuck.getUpdateRequired())).toBe(true);
  await settings.evaluate(() => new Promise(requestAnimationFrame));
  await expect(settings.getByRole("alertdialog")).toHaveCount(0);
  await expect(alert).toBeVisible();
});

const sampleBulletin = {
  id: 105,
  title: "Living allowance",
  title_clean: "Living allowance application",
  canonical_org: "student_affairs",
  content_tags: [],
  summary: null,
  source_url: "https://bulletin.ntust.edu.tw/p/bulletin-105",
  posted_at: "2026-11-25T16:30:00Z",
};

for (const [reason, body] of [
  ["a retired API", { error: "api_retired", message: "This API is retired.", current_api: "/v5" }],
  ["a retirement without an error code", {
    detail: "This API version has been retired. Update the app to the latest version.",
    current_api: "/v3",
  }],
] as const) {
  test(`${reason} also asks the student to update`, async ({ page, backendHandler }) => {
    backendHandler.respond = (_request, response) => respondJson(response, 410, body);

    await skipStartupLogin(page, "Skip for now");
    await expect(page.getByRole("alertdialog", { name: "Update Required" })).toBeVisible({ timeout: 3000 });
  });
}

for (const [reason, status, body] of [
  ["a server error", 500, { error: "internal_error", message: "Something went wrong." }],
  ["a 410 for another reason", 410, { error: "sync_revision_expired", message: "Revision expired." }],
] as const) {
  test(`${reason} shows the ordinary failure instead of the update prompt`, async ({ page, backendHandler }) => {
    backendHandler.respond = (_request, response) => respondJson(response, status, body);

    await skipStartupLogin(page, "Skip for now");
    const list = page.getByRole("region", { name: "Announcements", exact: true });
    await expect(list.getByRole("alert")).toHaveText("Failed to load bulletins", { timeout: 3000 });
    expect(await page.evaluate(() => window.tigerDuck.getUpdateRequired())).toBe(false);
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
  });
}

test("after Got it the app stays usable and later retirements do not ask again", async ({ page, backendHandler }) => {
  let retired = true;
  backendHandler.respond = (request, response) => {
    const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    if (retired || path === "/v4/bulletins/105") {
      respondJson(response, 410, { error: "app_version_retired", message: "Retired." });
    } else if (path === "/v4/bulletins") {
      respondJson(response, 200, { items: [sampleBulletin], next_cursor: null });
    } else {
      respondJson(response, 404, { error: "not_found", message: "Not found." });
    }
  };

  await skipStartupLogin(page, "Skip for now");
  const alert = page.getByRole("alertdialog", { name: "Update Required" });
  await alert.getByRole("button", { name: "Got it", exact: true }).click({ timeout: 3000 });
  await expect(alert).toHaveCount(0);

  retired = false;
  const list = page.getByRole("region", { name: "Announcements", exact: true });
  await list.getByRole("button", { name: "Retry", exact: true }).click();
  await list.getByRole("button", { name: /Living allowance application/ }).click();
  const detail = page.getByRole("region", { name: "Living allowance application" });
  await expect(detail.getByRole("alert")).toBeVisible({ timeout: 3000 });
  expect(await page.evaluate(() => window.tigerDuck.getUpdateRequired())).toBe(true);
  await expect(alert).toHaveCount(0);
});

async function signIn(page: Page) {
  const dialog = page.getByRole("dialog", { name: "Sign in to school system" });
  await dialog.getByLabel("Student ID", { exact: true }).fill(fakeStudentId);
  await dialog.getByLabel("Password", { exact: true }).fill(fakePassword);
  await dialog.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

for (const { request, retires, open } of [
  { request: "school sign-in", retires: (path: string) => path === "/v4/auth/login" },
  { request: "TigerSync", retires: (path: string) => path.startsWith("/v4/devices/") || path.startsWith("/v4/sync") },
  { request: "the semester lookup", retires: (path: string) => path === "/v4/calendar/semesters", open: "Assignments" },
  { request: "the course changes feed", retires: (path: string) => path === "/v4/calendar/course-changes" },
  { request: "the school calendar link", retires: (path: string) => path === "/links/ntust-calendar", open: "Calendar" },
  { request: "sign-out", retires: (path: string) => path === "/v3/auth/logout", open: "Settings" },
]) {
  test(`a retirement answered to ${request} asks the student to update`, async ({
    page, backendHandler, schoolHandler,
  }) => {
    schoolHandler.respond = fakeSchoolLogin();
    backendHandler.respond = (incoming, response) => {
      incoming.resume();
      const path = new URL(incoming.url ?? "/", "http://127.0.0.1").pathname;
      if (retires(path)) respondJson(response, 410, { error: "app_version_retired", message: "Retired." });
      else if (path === "/v4/auth/login") respondJson(response, 200, fakeTigerDuckSession);
      else respondJson(response, 404, { error: "not_found", message: "Not found." });
    };

    await signIn(page);
    if (open) await page.getByRole("button", { name: open, exact: true }).click();
    if (open === "Settings") await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(page.getByRole("alertdialog", { name: "Update Required" })).toBeVisible({ timeout: 5000 });
  });
}
