import type { Page } from "@playwright/test";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { fakePassword, fakeStudentId, withFakeTigerDuckLogin } from "./fixtures/school-login";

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
  backendHandler.respond = withFakeTigerDuckLogin(fakeTeachingTerm);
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
