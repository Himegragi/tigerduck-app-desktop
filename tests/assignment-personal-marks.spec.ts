import type { Page } from "@playwright/test";
import { withDesktop } from "./fixtures/electron";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { fakePassword, fakeStudentId } from "./fixtures/school-login";

test.use({ systemLanguages: ["en-US"] });

async function signInAndOpenAssignments(page: Page) {
  const login = page.getByRole("dialog", { name: "Sign in to school system" });
  await login.getByLabel("Student ID", { exact: true }).fill(fakeStudentId);
  await login.getByLabel("Password", { exact: true }).fill(fakePassword);
  await login.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("button", { name: "Assignments", exact: true }).click();
}

test("students set and clear a personal completion mark alongside formal Moodle status", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = fakeTeachingTerm;
  schoolHandler.respond = fakeAssignmentSchool();
  await signInAndOpenAssignments(page);

  const graph = page.getByRole("listitem").filter({ hasText: "Graph traversal" });
  const mark = graph.getByRole("combobox", { name: "Assignment personal mark" });
  const incomplete = page.getByText("Incomplete assignments (1)", { exact: true });
  await expect(mark).toHaveValue("");
  await mark.selectOption({ label: "Completed locally" });
  await expect(mark).toHaveValue("locally_completed");
  await expect(graph.getByText("Formal submission status", { exact: true })).toBeVisible();
  await expect(graph.getByText("Not submitted yet", { exact: true })).toBeVisible();
  await expect(incomplete).toBeVisible();

  await mark.selectOption({ label: "No mark" });
  await expect(mark).toHaveValue("");
  await expect(graph.getByText("Not submitted yet", { exact: true })).toBeVisible();
  await expect(incomplete).toBeVisible();
});

test("personal marks survive relaunch and stay with their own assignment", async ({
  backendHandler, backendOrigin, schoolHandler, schoolOrigin,
}, testInfo) => {
  backendHandler.respond = fakeTeachingTerm;
  schoolHandler.respond = fakeAssignmentSchool();
  const options = {
    systemLanguages: ["en-US"],
    testEndpoints: { backend: backendOrigin, school: schoolOrigin },
    testKeystore: "available" as const,
  };

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await signInAndOpenAssignments(page);
    const graph = page.getByRole("listitem").filter({ hasText: "Graph traversal" });
    const report = page.getByRole("listitem").filter({ hasText: "Group network report" });
    const graphMark = graph.getByRole("combobox", { name: "Assignment personal mark" });
    const reportMark = report.getByRole("combobox", { name: "Assignment personal mark" });
    await graphMark.selectOption({ label: "Completed locally" });
    await reportMark.selectOption({ label: "Archived" });
    await expect(graphMark).toHaveValue("locally_completed");
    await expect(reportMark).toHaveValue("archived");
    await expect(report.getByText("Submitted", { exact: true })).toBeVisible();
  }, testInfo, options);

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await page.getByRole("button", { name: "Assignments", exact: true }).click();
    const graph = page.getByRole("listitem").filter({ hasText: "Graph traversal" });
    const report = page.getByRole("listitem").filter({ hasText: "Group network report" });
    await expect(graph.getByRole("combobox", { name: "Assignment personal mark" })).toHaveValue("locally_completed");
    await expect(report.getByRole("combobox", { name: "Assignment personal mark" })).toHaveValue("archived");
    await expect(report.getByText("Submitted", { exact: true })).toBeVisible();
  }, testInfo, options);
});

test("signing out clears personal marks even while edits are being saved", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = fakeTeachingTerm;
  schoolHandler.respond = fakeAssignmentSchool();
  await signInAndOpenAssignments(page);

  const graph = page.getByRole("listitem").filter({ hasText: "Graph traversal" });
  const mark = graph.getByRole("combobox", { name: "Assignment personal mark" });
  await mark.selectOption({ label: "Completed locally" });
  await expect(mark).toHaveValue("locally_completed");

  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Sign out", exact: true }).evaluate(async (button) => {
    // Queue edits for Graph traversal and start sign-out in the same renderer turn.
    const writes = Array.from({ length: 12 }, () => window.tigerDuck.setAssignmentPersonalMark(11, "archived"));
    (button as HTMLButtonElement).click();
    await Promise.allSettled(writes);
  });
  await signInAndOpenAssignments(page);

  await expect(mark).toHaveValue("");
});
