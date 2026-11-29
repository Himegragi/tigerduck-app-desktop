import type { ElectronApplication, Page } from "@playwright/test";
import { withDesktop } from "./fixtures/electron";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { signInToSchool } from "./fixtures/sign-in";

test.use({ systemLanguages: ["en-US"] });

function homeAssignment(page: Page, title: string) {
  return page.getByRole("region", { name: "Upcoming Assignments", exact: true })
    .getByRole("listitem").filter({ hasText: title });
}

async function openGeneralSettings(desktop: ElectronApplication, page: Page) {
  const opened = desktop.waitForEvent("window");
  await page.keyboard.press("Control+Comma");
  const settings = await opened;
  await settings.waitForLoadState();
  await settings.getByRole("tab", { name: "General", exact: true }).click();
  return settings;
}

function showFullDueDate(settings: Page) {
  return settings.getByRole("region", { name: "Home", exact: true })
    .getByRole("switch", { name: "Show full due date", exact: true });
}

test("Show full due date switches Home due times between relative and full date and time", async ({
  desktop, page, backendHandler, schoolHandler,
}) => {
  const time = Date.parse("2026-07-01T10:00:00Z");
  await page.clock.install({ time });
  backendHandler.respond = fakeTeachingTerm;
  // Due 2026-07-04 18:30 in Taipei, three and a half days from now.
  schoolHandler.respond = fakeAssignmentSchool({ graphDueAt: time / 1000 + 3 * 86_400 + 1800 });
  await signInToSchool(page);
  const graph = homeAssignment(page, "Graph traversal");
  await expect(graph).toContainText("4 days later");

  const settings = await openGeneralSettings(desktop, page);
  await expect(showFullDueDate(settings)).not.toBeChecked();
  await showFullDueDate(settings).check();
  await expect(graph).toContainText("7/4 18:30");
  await expect(graph).not.toContainText("later");

  await showFullDueDate(settings).uncheck();
  await expect(graph).toContainText("4 days later");
});

test("Show full due date stays on after the app restarts", async ({
  backendHandler, schoolHandler, backendOrigin, schoolOrigin, systemLanguages,
}, testInfo) => {
  const options = {
    systemLanguages,
    testEndpoints: { backend: backendOrigin, school: schoolOrigin },
    testKeystore: "available" as const,
  };
  backendHandler.respond = fakeTeachingTerm;
  // Due 2034-12-21 08:00 in Taipei.
  schoolHandler.respond = fakeAssignmentSchool({ graphDueAt: 2_050_272_000 });
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await signInToSchool(page);
    await expect(homeAssignment(page, "Graph traversal")).toContainText("days later");
    const settings = await openGeneralSettings(desktop, page);
    await showFullDueDate(settings).check();
    await expect(homeAssignment(page, "Graph traversal")).toContainText("12/21 08:00");
  }, testInfo, options);

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(homeAssignment(page, "Graph traversal")).toContainText("12/21 08:00");
    const settings = await openGeneralSettings(desktop, page);
    await expect(showFullDueDate(settings)).toBeChecked();
  }, testInfo, options);
});
