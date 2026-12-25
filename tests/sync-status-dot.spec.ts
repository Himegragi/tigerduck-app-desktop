import type { Page } from "@playwright/test";
import { assignmentRow } from "./fixtures/home-assignments";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { fakeSchoolLogin, withFakeTigerDuckLogin } from "./fixtures/school-login";
import { signOutInSettings } from "./fixtures/settings";
import { signInToSchool, skipStartupLogin } from "./fixtures/sign-in";
import { fakeEmptyTigerSync } from "./fixtures/tigersync";

test.use({ systemLanguages: ["en-US"] });

test.beforeEach(({ backendHandler, schoolHandler }) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  schoolHandler.respond = fakeSchoolLogin();
});

function syncStatus(page: Page) {
  return page.getByRole("button", { name: "Sync status" });
}

async function signIn(page: Page) {
  await expect(await signInToSchool(page)).toHaveCount(0);
}

test("a student who skipped signing in sees no sync status dot on any page", async ({ page }) => {
  await skipStartupLogin(page);
  for (const name of ["Home", "Class table", "Calendar", "Announcements"]) {
    await page.getByRole("navigation").getByRole("button", { name, exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
    await expect(page.getByRole("button", { name: "Refresh", exact: true })).toBeVisible();
    await expect(syncStatus(page)).toHaveCount(0);
    await expect(page.getByRole("status", { name: "Sync status" })).toHaveCount(0);
  }
});

test("a global failure shows on dependent pages and leaves More's list", async ({ page }) => {
  await signIn(page);
  for (const name of ["Home", "Class table", "Calendar"]) {
    await page.getByRole("navigation").getByRole("button", { name, exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
    await expect(syncStatus(page)).toHaveCount(1);
  }
  await page.getByRole("navigation").getByRole("button", { name: "More", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("More");
  await expect(syncStatus(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Refresh", exact: true })).toHaveCount(0);
});

test("a healthy global sync shows progress without a details button and disappears on success", async ({
  page, schoolHandler, backendHandler,
}) => {
  const school = fakeAssignmentSchool();
  const release = Promise.withResolvers<void>();
  let holding = false;
  schoolHandler.respond = async (request, response) => {
    if (holding && request.url?.startsWith("/webservice/rest/server.php")) await release.promise;
    return school(request, response);
  };
  // TigerSync has to sync too for the dot to read OK, as on Mac where a failed sync turns the backend red.
  backendHandler.respond = fakeEmptyTigerSync({}, fakeTeachingTerm);
  await page.clock.install();
  await signIn(page);
  const status = syncStatus(page);
  const refresh = page.getByRole("button", { name: "Refresh", exact: true });
  // Home's first Moodle load starts after TigerSync can already read OK; holding Moodle before it ends
  // would hold that load instead of this test's refresh.
  await expect(assignmentRow(page, "Graph traversal")).toBeVisible();
  await expect(refresh).toBeEnabled();
  await expect(status).toHaveCount(0);

  holding = true;
  try {
    await refresh.click();
    const progress = page.getByRole("status", { name: "Sync status" });
    await expect(progress).toHaveAccessibleDescription("Syncing…");
    await expect(status).toHaveCount(0);
    await expect(refresh).toBeDisabled();
    await page.clock.runFor(2000);
    await expect(progress).toBeVisible();
  } finally {
    release.resolve();
  }
  await expect(refresh).toBeEnabled();
  await expect(status).toHaveCount(0);
  await expect(page.getByRole("status", { name: "Sync status" })).toHaveCount(0);
});

test("Announcements shows its own dot, which counts from the last announcements update", async ({
  page, backendHandler,
}) => {
  backendHandler.respond = withFakeTigerDuckLogin((request, response) => {
    if (new URL(request.url ?? "/", "http://127.0.0.1").pathname !== "/v4/bulletins") {
      return response.writeHead(404).end();
    }
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
      items: [{
        id: 105, title: "Scholarship applications", title_clean: null, canonical_org: "student_affairs",
        summary: null, posted_at: "2026-11-26T00:00:00Z",
      }],
      next_cursor: null,
    }));
  });
  await signIn(page);
  // The fake school has no Moodle assignments, so school data has never been updated.
  await syncStatus(page).click();
  await expect(page.getByText("Never updated", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");

  await page.getByRole("navigation").getByRole("button", { name: "Announcements", exact: true }).click();
  await expect(page.getByRole("button", { name: /Scholarship applications/ })).toBeVisible();
  await expect(syncStatus(page)).toHaveCount(1);
  await syncStatus(page).click();
  await expect(page.getByText("Just now", { exact: true })).toBeVisible();
  await expect(page.getByText("Never updated", { exact: true })).toHaveCount(0);
});

test("signing out forgets the last update, so the next sign-in starts from never updated", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeAssignmentSchool();
  // A backend failure makes the timestamp visible while Moodle still updates successfully.
  backendHandler.respond = fakeEmptyTigerSync({ failure: 403 }, fakeTeachingTerm);
  await signIn(page);
  const status = syncStatus(page);
  await expect(status).toHaveAccessibleDescription("Failed");
  await status.click();
  await expect(page.getByText("Just now", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");

  await signOutInSettings(desktop, page);
  // The school no longer answers Moodle, so nothing updates school data after this sign-in.
  schoolHandler.respond = fakeSchoolLogin();
  await signIn(page);
  await expect(status).toHaveAccessibleDescription("Failed");
  await status.click();
  await expect(page.getByText("Never updated", { exact: true })).toBeVisible();
});
