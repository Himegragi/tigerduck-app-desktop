import { expect, test } from "./fixtures/network";
import { fakeSchoolLogin, fakeStudentId } from "./fixtures/school-login";
import { openSettings, signInFromSettings, signOutInSettings } from "./fixtures/settings";
import { loginScreen, signInToSchool, skipStartupLogin } from "./fixtures/sign-in";

test.use({ systemLanguages: ["en-US"] });

test("signing in on the settings window's Account tab updates the main window", async ({
  desktop, page, schoolHandler,
}) => {
  schoolHandler.respond = fakeSchoolLogin();
  await skipStartupLogin(page);
  await expect(page.getByRole("status")).toHaveCount(0);

  const settings = await signInFromSettings(desktop, page);
  await expect(await loginScreen(settings)).toHaveCount(0);
  await expect(settings.getByRole("tab", { name: "Account", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(settings.getByText(fakeStudentId, { exact: true })).toBeVisible();
  await expect(settings.getByRole("button", { name: "Sign out", exact: true })).toBeVisible();
  await expect(page.getByRole("status")).toHaveText("Signed in to NTUST SSO");
});

test("the sign-in screen opens in the settings window, and Back returns to the Account tab", async ({
  desktop, page,
}) => {
  await skipStartupLogin(page);
  const settings = await openSettings(desktop, page, "account");
  await settings.getByRole("button", { name: "Sign in", exact: true }).click();

  const login = await loginScreen(settings);
  await expect(login).toBeVisible();
  await expect(settings.getByRole("tablist")).toBeHidden();
  await expect(await loginScreen(page)).toHaveCount(0);
  await login.getByRole("button", { name: "Back", exact: true }).click();
  await expect(login).toHaveCount(0);
  await expect(settings.getByRole("tab", { name: "Account", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(settings.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
});

test("signing out on the Account tab returns the main window to the sign-in screen", async ({
  desktop, page, schoolHandler,
}) => {
  schoolHandler.respond = fakeSchoolLogin();
  await expect(await signInToSchool(page)).toHaveCount(0);

  const settings = await signOutInSettings(desktop, page);
  const login = await loginScreen(page);
  await expect(login).toBeVisible();
  await expect(login.getByRole("button", { name: "Skip for now", exact: true })).toBeVisible();
  await expect(page.getByRole("navigation")).toHaveCount(0);
  await expect(settings.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  await expect(settings.getByText(fakeStudentId, { exact: true })).toHaveCount(0);
});

test("signing in on the main window updates an open settings window", async ({ desktop, page, schoolHandler }) => {
  schoolHandler.respond = fakeSchoolLogin();
  const settings = await openSettings(desktop, page, "account");
  await expect(settings.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  await settings.getByRole("tab", { name: "TigerSync", exact: true }).click();
  // Only the account-free Essential information switch shows while signed out.
  await expect(settings.getByRole("switch")).toHaveCount(1);
  await expect(settings.getByRole("switch", { name: "Sync course information" })).toHaveCount(0);

  await expect(await signInToSchool(page)).toHaveCount(0);
  await expect(settings.getByRole("switch", { name: "Sync course information" })).toBeVisible();
  await settings.getByRole("tab", { name: "Account", exact: true }).click();
  await expect(settings.getByText(fakeStudentId, { exact: true })).toBeVisible();
});

test("the main window no longer has a settings page", async ({ desktop, page }) => {
  await skipStartupLogin(page);
  const navigation = page.getByRole("navigation", { name: "TigerDuck" });
  const opened = desktop.waitForEvent("window");
  await navigation.getByRole("button", { name: "Settings", exact: true }).click();
  await opened;

  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Announcements");
  await expect(navigation.getByRole("button", { name: "Announcements", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(navigation.getByRole("button", { name: "Settings", exact: true })).not.toHaveAttribute("aria-current");
});
