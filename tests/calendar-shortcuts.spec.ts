import type { Page } from "@playwright/test";
import { skipStartupLogin } from "./fixtures/electron";
import { fakeAssignmentSchool } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { fakePassword, fakeStudentId, withFakeTigerDuckLogin } from "./fixtures/school-login";

test.use({ systemLanguages: ["en-US"] });

async function openCalendar(page: Page) {
  await page.clock.setFixedTime(new Date("2027-01-15T02:00:00Z"));
  await skipStartupLogin(page, "Skip for now");
  await page.getByRole("button", { name: "Calendar", exact: true }).click();
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const login = page.getByRole("dialog");
  await login.getByLabel("Student ID", { exact: true }).fill(fakeStudentId);
  await login.getByLabel("Password", { exact: true }).fill(fakePassword);
  await login.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "January 2027" })).toBeVisible();
}

test.beforeEach(({ schoolHandler, backendHandler }) => {
  schoolHandler.respond = fakeAssignmentSchool();
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => {
    response.writeHead(404).end();
  });
});

test("Ctrl+Left and Ctrl+Right move the calendar one month and keep the selected day", async ({ page }) => {
  await openCalendar(page);
  await page.getByRole("button", { name: /January 20, 2027/ }).click();

  await page.keyboard.press("Control+ArrowRight");
  await expect(page.getByRole("heading", { name: "February 2027" })).toBeVisible();
  await page.keyboard.press("Control+ArrowRight");
  await expect(page.getByRole("heading", { name: "March 2027" })).toBeVisible();
  await page.keyboard.press("Control+ArrowLeft");
  await page.keyboard.press("Control+ArrowLeft");
  await page.keyboard.press("Control+ArrowLeft");
  await expect(page.getByRole("heading", { name: "December 2026" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Wednesday, January 20, 2027" })).toBeVisible();

  await page.keyboard.press("Control+ArrowRight");
  await expect(page.getByRole("button", { name: /January 20, 2027/, pressed: true })).toBeVisible();
});

test("the Today button explains that it jumps to today", async ({ page }) => {
  await openCalendar(page);

  const todayButton = page.getByRole("button", { name: "Today", exact: true });
  await todayButton.hover();
  await expect(todayButton).toHaveAttribute("title", "Jump to today");
  await expect(todayButton).toHaveAccessibleDescription("Jump to today");
});
