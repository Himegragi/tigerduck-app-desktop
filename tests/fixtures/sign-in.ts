import type { Locator, Page } from "@playwright/test";
import { fakePassword, fakeStudentId } from "./school-login";

// Every spec reaches the school sign-in screen through these helpers, so a change to how that
// screen is presented is a change to this file only.

async function appMessages(page: Page) {
  await page.waitForLoadState();
  return page.evaluate(async () => (await window.tigerDuck.getLocalization()).messages);
}

/** The school sign-in screen, named in the app's current language. */
export async function loginScreen(page: Page): Promise<Locator> {
  const messages = await appMessages(page);
  return page.getByRole("dialog", { name: messages.onboarding_sign_in_button });
}

/** Fills the sign-in screen and submits it. Returns the screen so callers can assert the outcome. */
export async function signInToSchool(
  page: Page,
  { studentId = fakeStudentId, password = fakePassword }: { studentId?: string; password?: string } = {},
): Promise<Locator> {
  const messages = await appMessages(page);
  const login = await loginScreen(page);
  await login.getByLabel(messages.sign_in_student_id, { exact: true }).fill(studentId);
  await login.getByLabel(messages.sign_in_password, { exact: true }).fill(password);
  await login.getByRole("button", { name: messages.action_sign_in, exact: true }).click();
  return login;
}

/** Skips the startup sign-in. Pass `label` to also check the skip button's localized text. */
export async function skipStartupLogin(page: Page, label?: string) {
  const login = await loginScreen(page);
  const name = label ?? (await appMessages(page)).onboarding_skip_for_now;
  await login.getByRole("button", { name, exact: true }).click();
}
