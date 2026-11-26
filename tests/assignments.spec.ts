import type { Page } from "@playwright/test";
import { skipStartupLogin, withDesktop } from "./fixtures/electron";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { fakePassword, fakeStudentId } from "./fixtures/school-login";

test.use({ systemLanguages: ["en-US"] });

async function openAssignments(page: Page) {
  await page.getByRole("button", { name: "Assignments", exact: true }).click();
}

async function signInFromAssignments(page: Page) {
  await skipStartupLogin(page, "Skip for now");
  await openAssignments(page);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const login = page.getByRole("dialog", { name: "Sign in to school system" });
  await login.getByLabel("Student ID", { exact: true }).fill(fakeStudentId);
  await login.getByLabel("Password", { exact: true }).fill(fakePassword);
  await login.getByRole("button", { name: "Sign in", exact: true }).click();
}

test("assignments show the teaching term and school roster with formal Moodle submission status", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = fakeTeachingTerm;
  schoolHandler.respond = fakeAssignmentSchool();
  await signInFromAssignments(page);

  const rows = page.getByRole("listitem");
  const graph = rows.filter({ hasText: "Graph traversal" });
  await expect(graph).toContainText("Algorithms");
  await expect(graph).toContainText("Not submitted yet");
  await expect(graph.locator("time")).toHaveAttribute("datetime", "2034-12-21T00:00:00.000Z");
  const group = rows.filter({ hasText: "Group network report" });
  await expect(group).toContainText("Networks");
  await expect(group.getByText("Submitted", { exact: true })).toBeVisible();
  await expect(rows).toHaveCount(2);
  await expect(page.getByText("Incomplete assignments (1)", { exact: true })).toBeVisible();
});

test("refreshing assignments after Moodle expires signs in again and uses the new token", async ({
  backendHandler, backendOrigin, schoolHandler, schoolOrigin, systemLanguages,
}, testInfo) => {
  backendHandler.respond = fakeTeachingTerm;
  schoolHandler.respond = fakeAssignmentSchool();
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await signInFromAssignments(page);
    await expect(page.getByText("Group network report", { exact: true })).toBeVisible();

    schoolHandler.respond = fakeAssignmentSchool({
      webserviceToken: "fixture-replacement-token",
      reportTitle: "Updated group network report",
    });
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await expect(page.getByText("Updated group network report", { exact: true })).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }, testInfo, {
    systemLanguages,
    testEndpoints: { school: schoolOrigin, backend: backendOrigin },
    testKeystore: "available",
  });
});

test("a partial refresh shows changed assignments and keeps their last known submission status", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = fakeTeachingTerm;
  schoolHandler.respond = fakeAssignmentSchool();
  await signInFromAssignments(page);
  const status = page.getByRole("button", { name: "Sync status" });
  const oldAge = page.getByText("2 min ago", { exact: true });
  await expect(status).toHaveAccessibleDescription("OK");
  await page.clock.setFixedTime(Date.now() + 150_000);
  await status.click();
  await expect(oldAge).toBeVisible();
  await page.keyboard.press("Escape");

  schoolHandler.respond = fakeAssignmentSchool({
    reportTitle: "Revised network report",
    failReportStatus: true,
  });
  await page.getByRole("button", { name: "Refresh", exact: true }).click();

  const report = page.getByRole("listitem").filter({ hasText: "Revised network report" });
  await expect(report.getByText("Submitted", { exact: true })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveText("Couldn't refresh");
  await expect(status).toHaveAccessibleDescription("Failed");
  await status.click();
  await expect(oldAge).toBeVisible();
});

test("assignments open from the cache while offline and update when Moodle is reachable again", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = fakeTeachingTerm;
  schoolHandler.respond = fakeAssignmentSchool();
  await signInFromAssignments(page);
  await expect(page.getByRole("button", { name: "Sync status" })).toHaveAccessibleDescription("OK");
  await page.clock.setFixedTime(Date.now() + 150_000);

  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const offlineRequest = Promise.withResolvers<void>();
  const disconnect = Promise.withResolvers<void>();
  schoolHandler.respond = (request) => {
    offlineRequest.resolve();
    void disconnect.promise.then(() => request.socket.destroy());
  };

  const report = page.getByRole("listitem").filter({ hasText: "Group network report" });
  const status = page.getByRole("button", { name: "Sync status" });
  const refresh = page.getByRole("button", { name: "Refresh", exact: true });
  const oldAge = page.getByText("2 min ago", { exact: true });
  try {
    await openAssignments(page);
    await offlineRequest.promise;
    await expect(report.getByText("Submitted", { exact: true })).toBeVisible();
    await expect(refresh).toBeDisabled();
    await status.click();
    await expect(oldAge).toBeVisible();
  } finally {
    disconnect.resolve();
  }
  await expect(page.getByRole("alert")).toHaveText("Unable to connect. Please check your network connection.");
  await expect(report).toBeVisible();
  await expect(refresh).toBeEnabled();
  await expect(status).toHaveAccessibleDescription("Failed");
  await expect(oldAge).toBeVisible();
  await page.keyboard.press("Escape");

  schoolHandler.respond = fakeAssignmentSchool({ reportTitle: "Revised network report" });
  await page.clock.setFixedTime(new Date());
  await refresh.click();
  await expect(page.getByText("Revised network report", { exact: true })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(status).toHaveAccessibleDescription("OK");
  await status.click();
  await expect(page.getByText("Just now", { exact: true })).toBeVisible();
});

test("a selection-term rollover keeps the teaching-term school roster", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = fakeTeachingTerm;
  schoolHandler.respond = fakeAssignmentSchool();
  await signInFromAssignments(page);
  await expect(page.getByText("Group network report", { exact: true })).toBeVisible();

  schoolHandler.respond = fakeAssignmentSchool({
    selectionTerm: "1151",
    rosterCourse: "CS300001",
    reportTitle: "Updated group network report",
  });
  await page.getByRole("button", { name: "Refresh", exact: true }).click();

  await expect(page.getByText("Updated group network report", { exact: true })).toBeVisible();
  await expect(page.getByText("Old history homework", { exact: true })).toHaveCount(0);
});

test("signing out clears saved assignments and their last successful update", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = fakeTeachingTerm;
  const live = fakeAssignmentSchool();
  schoolHandler.respond = live;
  await signInFromAssignments(page);
  const status = page.getByRole("button", { name: "Sync status" });
  await expect(status).toHaveAccessibleDescription("OK");
  await expect(page.getByText("Group network report", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  schoolHandler.respond = (request, response) => {
    if (request.url?.startsWith("/webservice/rest/server.php")) return request.destroy();
    return live(request, response);
  };

  await signInFromAssignments(page);
  await expect(page.getByRole("alert")).toHaveText("Unable to connect. Please check your network connection.");
  await expect(page.getByText("Group network report", { exact: true })).toHaveCount(0);
  await status.click();
  await expect(page.getByText("Never updated", { exact: true })).toBeVisible();
});
