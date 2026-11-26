import { join } from "node:path";
import type { ServerResponse } from "node:http";
import type { Page } from "@playwright/test";
import { LocalCache } from "../src/main/local-cache";
import { skipStartupLogin, withDesktop } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";
import { fakePassword, fakeSchoolLogin, fakeStudentId } from "./fixtures/school-login";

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

async function signInFromSettings(page: Page) {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const login = page.getByRole("dialog", { name: "Sign in to school system" });
  await login.getByLabel("Student ID", { exact: true }).fill(fakeStudentId);
  await login.getByLabel("Password", { exact: true }).fill(fakePassword);
  await login.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("status")).toHaveText(`Signed in as ${fakeStudentId}`);
  return login;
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
    const login = await signInFromSettings(page);

    const signOut = page.getByRole("button", { name: "Sign out", exact: true });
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
    await expect(page.getByRole("dialog", { name: "Sign in to school system" })).toBeVisible();
    await expect(page.getByText(fakeStudentId, { exact: false })).toHaveCount(0);
  }, testInfo, options);
});

test("signing out removes a feature's saved personal data and preserves offline public bulletins", async ({
  backendHandler, backendOrigin, schoolHandler, schoolOrigin,
}, testInfo) => {
  schoolHandler.respond = fakeSchoolLogin();
  const bulletinTitle = "Public fixture bulletin";
  backendHandler.respond = (request, response) => {
    if (request.method === "POST" && request.url === "/v4/auth/login") {
      replyWithSession(response);
      return;
    }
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
    testInfo.outputPath(join("user-data", "feature-cache", "personal", "previous-feature", "snapshot.json")),
    (value): value is string => typeof value === "string",
  );
  await previousCache.write("Previous student's data");
  const bulletin = (page: Page) => page.getByRole("button", { name: new RegExp(bulletinTitle) });

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await skipStartupLogin(page, "Skip for now");
    await expect(bulletin(page)).toBeVisible();
    const login = await signInFromSettings(page);
    await page.getByRole("button", { name: "Announcements", exact: true }).click();
    await page.getByRole("button", { name: "Mark as read", exact: true }).click();
    await expect(bulletin(page)).toHaveAccessibleDescription("Read");
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    backendHandler.respond = (request) => request.socket.destroy();
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(login).toBeVisible();
  }, testInfo, options);

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await skipStartupLogin(page, "Skip for now");
    await expect(bulletin(page)).toBeVisible();
    await expect(bulletin(page)).toHaveAccessibleDescription("Unread");
    expect(await previousCache.read()).toBeUndefined();
  }, testInfo, options);
});

test("signing out revokes the current TigerDuck session", async ({
  backendHandler, backendOrigin, schoolHandler, schoolOrigin,
}, testInfo) => {
  schoolHandler.respond = fakeSchoolLogin();
  const savedSession = new LocalCache(
    testInfo.outputPath("user-data", "tigerduck-session.json"),
    (value): value is string => typeof value === "string",
  );
  let active = false;
  backendHandler.respond = (request, response) => {
    if (request.method === "POST" && request.url === "/v4/auth/login") {
      active = true;
      replyWithSession(response);
    } else if (request.method === "POST" && request.url === "/v3/auth/logout" &&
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
    const login = await signInFromSettings(page);
    expect(active).toBe(true);
    if (process.platform === "win32") expect(await savedSession.read()).toBeDefined();
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(login).toBeVisible();
    expect(active).toBe(false);
    expect(await savedSession.read()).toBeUndefined();
  }, testInfo, {
    systemLanguages: ["en-US"],
    testEndpoints: { backend: backendOrigin, school: schoolOrigin },
  });
});
