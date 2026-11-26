import { join } from "node:path";
import type { Page } from "@playwright/test";
import { LocalCache } from "../src/main/local-cache";
import { withDesktop } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";
import { fakePassword, fakeSchoolLogin, fakeStudentId } from "./fixtures/school-login";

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
    const login = await signInFromSettings(page);

    const signOut = page.getByRole("button", { name: "Sign out", exact: true });
    await expect(signOut).toBeVisible();
    await signOut.click();
    await expect(login).toBeVisible();
    await expect(login.getByLabel("Student ID", { exact: true })).toHaveValue("");
    await expect(login.getByLabel("Password", { exact: true })).toHaveValue("");
    await expect(page.getByText(fakeStudentId, { exact: false })).toHaveCount(0);
    // A renderer reload reads the main-process session again, even before exiting the app.
    await page.reload();
    await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
    await expect(page.getByText(fakeStudentId, { exact: false })).toHaveCount(0);
  }, testInfo, options);

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
    await expect(page.getByText(fakeStudentId, { exact: false })).toHaveCount(0);
  }, testInfo, options);
});

test("signing out removes a feature's saved personal data and preserves offline public bulletins", async ({
  backendHandler, backendOrigin, schoolHandler, schoolOrigin,
}, testInfo) => {
  schoolHandler.respond = fakeSchoolLogin();
  const bulletinTitle = "Public fixture bulletin";
  backendHandler.respond = (request, response) => {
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
    await page.getByRole("button", { name: "Announcements", exact: true }).click();
    await expect(bulletin(page)).toBeVisible();
    const login = await signInFromSettings(page);
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(login).toBeVisible();
  }, testInfo, options);

  backendHandler.respond = (request) => request.socket.destroy();
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await page.getByRole("button", { name: "Announcements", exact: true }).click();
    await expect(bulletin(page)).toBeVisible();
    expect(await previousCache.read()).toBeUndefined();
  }, testInfo, options);
});
