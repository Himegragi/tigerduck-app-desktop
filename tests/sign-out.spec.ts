import type { ServerResponse } from "node:http";
import type { ElectronApplication, Page } from "@playwright/test";
import { LocalCache } from "../src/main/local-cache";
import { desktopProfilePath, withDesktop } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";
import { fakeSchoolLogin, fakeStudentId } from "./fixtures/school-login";
import { signInFromSettings, signOutButton, signOutInSettings } from "./fixtures/settings";
import { loginScreen, skipStartupLogin } from "./fixtures/sign-in";

const accessToken = "fixture-logout-access-token";

function replyWithSession(response: ServerResponse) {
  response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({
    access_token: accessToken,
    refresh_token: "fixture-refresh-token",
    token_type: "Bearer",
    expires_in: 3600,
    user: { id: "fixture-user", student_id: fakeStudentId, display_name: null },
    device_id: "fixture-server-device",
  }));
}

/** Signs in from the settings window and returns the main window's sign-in screen. */
async function signInWithSettings(desktop: ElectronApplication, page: Page) {
  await signInFromSettings(desktop, page);
  await expect(page.getByRole("status").filter({ hasText: /^Signed in to NTUST SSO$/ })).toBeVisible();
  return loginScreen(page);
}

test("signing out in Settings returns to an empty sign-in form and survives a restart", async ({
  backendOrigin, schoolHandler, schoolOrigin,
}, testInfo) => {
  schoolHandler.respond = fakeSchoolLogin();
  const options = {
    systemLanguages: ["en-US"],
    testEndpoints: { backend: backendOrigin, school: schoolOrigin },
  };

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await skipStartupLogin(page, "Skip for now");
    const login = await signInWithSettings(desktop, page);

    const signOut = await signOutButton(desktop, page);
    await expect(signOut).toBeVisible();
    await signOut.click();
    await expect(login).toBeVisible();
    await expect(login.getByRole("button", { name: "Skip for now" })).toBeVisible();
    await expect(page.getByRole("navigation", { includeHidden: true })).toHaveCount(0);
    await expect(login.getByLabel("Student ID", { exact: true })).toHaveValue("");
    await expect(login.getByLabel("Password", { exact: true })).toHaveValue("");
    await expect(page.getByText(fakeStudentId, { exact: false })).toHaveCount(0);
    // A renderer reload reads the main-process session again, even before exiting the app.
    await page.reload();
    await expect(login).toBeVisible();
    await expect(page.getByText(fakeStudentId, { exact: false })).toHaveCount(0);
  }, testInfo, options);

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(await loginScreen(page)).toBeVisible();
    await expect(page.getByText(fakeStudentId, { exact: false })).toHaveCount(0);
  }, testInfo, options);
});

test("signing out removes a feature's saved personal data including cached bulletins", async ({
  backendHandler, backendOrigin, schoolHandler, schoolOrigin,
}, testInfo) => {
  schoolHandler.respond = fakeSchoolLogin();
  test.slow(); // Two launches and two school sign-ins.
  const bulletinTitle = "Private fixture bulletin";
  let offline = false;
  backendHandler.respond = (request, response) => {
    if (request.method === "POST" && request.url === "/v4/auth/login") {
      replyWithSession(response);
      return;
    }
    if (offline) return response.writeHead(503).end();
    if (!request.url?.startsWith("/v4/bulletins?")) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({
      items: [{
        id: 105, title: bulletinTitle, title_clean: null, canonical_org: null,
        summary: null, posted_at: null,
      }],
      next_cursor: null,
    }));
  };
  const options = {
    systemLanguages: ["en-US"],
    testEndpoints: { backend: backendOrigin, school: schoolOrigin },
  };
  // The personal feature can be unopened in the current process.
  const previousCache = new LocalCache(
    desktopProfilePath(testInfo, "feature-cache", "personal", "previous-feature", "snapshot.json"),
    (value): value is string => typeof value === "string",
  );
  await previousCache.write("Previous student's data");
  const bulletin = (page: Page) => page.getByRole("button", { name: new RegExp(bulletinTitle) });

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await skipStartupLogin(page, "Skip for now");
    await expect(bulletin(page)).toHaveCount(0);
    const login = await signInWithSettings(desktop, page);
    await page.getByRole("button", { name: "Announcements", exact: true }).click();
    await page.getByRole("button", { name: "Mark as read", exact: true }).click();
    await expect(bulletin(page)).toHaveAccessibleDescription("");
    offline = true;
    await signOutInSettings(desktop, page);
    await expect(login).toBeVisible();
  }, testInfo, options);

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await skipStartupLogin(page, "Skip for now");
    await expect(page.getByText("Sign in to view bulletins")).toBeVisible();
    await expect(bulletin(page)).toHaveCount(0);
    await signInWithSettings(desktop, page);
    await page.getByRole("button", { name: "Announcements", exact: true }).click();
    await expect(page.getByText("Unable to load content", { exact: true })).toBeVisible();
    await expect(bulletin(page)).toHaveCount(0);
    expect(await previousCache.read()).toBeUndefined();
    offline = false;
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await expect(bulletin(page)).toHaveAccessibleDescription("Unread");
  }, testInfo, options);
});

test("signing out deletes this device, which ends its TigerDuck session", async ({
  backendHandler, backendOrigin, schoolHandler, schoolOrigin,
}, testInfo) => {
  schoolHandler.respond = fakeSchoolLogin();
  const savedSession = new LocalCache(
    desktopProfilePath(testInfo, "tigerduck-session.json"),
    (value): value is string => typeof value === "string",
  );
  let active = false;
  backendHandler.respond = (request, response) => {
    if (request.method === "POST" && request.url === "/v4/auth/login") {
      active = true;
      replyWithSession(response);
    } else if (request.method === "DELETE" && /^\/v4\/devices\/[0-9a-f-]{36}$/.test(request.url ?? "") &&
        request.headers.authorization === `Bearer ${accessToken}`) {
      active = false;
      response.writeHead(204).end();
    } else {
      response.writeHead(404).end();
    }
  };

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await skipStartupLogin(page, "Skip for now");
    const login = await signInWithSettings(desktop, page);
    expect(active).toBe(true);
    if (process.platform === "win32") expect(await savedSession.read()).toBeDefined();
    await signOutInSettings(desktop, page);
    await expect(login).toBeVisible();
    await expect.poll(() => active).toBe(false);
    expect(await savedSession.read()).toBeUndefined();
  }, testInfo, {
    systemLanguages: ["en-US"],
    testEndpoints: { backend: backendOrigin, school: schoolOrigin },
  });
});
