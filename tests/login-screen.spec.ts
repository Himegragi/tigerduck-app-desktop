import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures/network";
import { fakePassword, fakeSchoolLogin, fakeStudentId } from "./fixtures/school-login";
import { loginScreen, signInToSchool, skipStartupLogin } from "./fixtures/sign-in";

test.use({ systemLanguages: ["en-US"] });

async function expectFullWindow(page: Page, login: Locator) {
  const size = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  await expect.poll(async () => {
    const box = await login.boundingBox();
    return box && Object.fromEntries(Object.entries(box).map(([key, value]) => [key, Math.round(value)]));
  }).toEqual({ x: 0, y: 0, ...size });
}

test("the sign-in screen fills the window at first launch and again after sign-out", async ({ page, schoolHandler }) => {
  schoolHandler.respond = fakeSchoolLogin();
  const login = await loginScreen(page);
  await expect(login).toBeVisible();
  await expectFullWindow(page, login);
  await expect(login.getByRole("heading", { name: "TigerDuck", exact: true })).toBeVisible();
  await expect(login.getByText("Sign in with your NTUST SSO account", { exact: true })).toBeVisible();
  await expect(login.getByText(
    "This app is not affiliated with National Taiwan University of Science and Technology.",
    { exact: true },
  )).toBeVisible();
  await expect(page.getByRole("navigation")).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await expect(await signInToSchool(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();

  await expect(login).toBeVisible();
  await expectFullWindow(page, login);
  await expect(page.getByRole("navigation")).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("Enter in the student ID moves to the password, and Enter there signs in", async ({ page, schoolHandler }) => {
  const school = fakeSchoolLogin();
  let schoolRequests = 0;
  schoolHandler.respond = (request, response) => {
    schoolRequests += 1;
    school(request, response);
  };
  const login = await loginScreen(page);
  const studentId = login.getByLabel("Student ID", { exact: true });
  const password = login.getByLabel("Password", { exact: true });
  await expect(studentId).toBeFocused();

  await password.fill(fakePassword);
  await studentId.fill(fakeStudentId);
  await studentId.press("Enter");
  await expect(password).toBeFocused();
  await expect(password).toHaveValue(fakePassword);
  expect(schoolRequests).toBe(0);

  await password.press("Enter");
  await expect(login).toHaveCount(0);
  await expect(page.getByRole("status")).toHaveText("Signed in to NTUST SSO");
});

test("the eye button reveals and hides the password", async ({ page }) => {
  const login = await loginScreen(page);
  const password = login.getByLabel("Password", { exact: true });
  await password.fill(fakePassword);
  await expect(password).toHaveAttribute("type", "password");

  const show = login.getByRole("button", { name: "Show password", exact: true });
  await expect(show).toHaveText("");
  await show.click();
  await expect(password).toHaveAttribute("type", "text");
  await login.getByRole("button", { name: "Hide password", exact: true }).click();
  await expect(password).toHaveAttribute("type", "password");
});

test("signing in from a sign-in-required page shows the full sign-in screen and Back returns to the page", async ({
  page,
}) => {
  await skipStartupLogin(page);
  await page.getByRole("button", { name: "Calendar", exact: true }).click();
  await page.getByRole("button", { name: "Sign in", exact: true }).click();

  const login = await loginScreen(page);
  await expect(login).toBeVisible();
  await expectFullWindow(page, login);
  await expect(page.getByRole("navigation")).toHaveCount(0);
  await expect(login.getByRole("button", { name: "Skip for now", exact: true })).toHaveCount(0);

  await login.getByRole("button", { name: "Back", exact: true }).click();
  await expect(login).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Calendar", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Not signed in", exact: true })).toBeVisible();
});
