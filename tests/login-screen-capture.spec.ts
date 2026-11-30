import type { ElectronApplication } from "@playwright/test";
import { expect, test } from "./fixtures/network";
import { fakeSchoolLogin } from "./fixtures/school-login";
import { loginScreen, signInToSchool, skipStartupLogin } from "./fixtures/sign-in";

test.use({ systemLanguages: ["en-US"] });

// Like MacLoginView's .screenCaptureProtected(): while the sign-in screen shows, screenshots and
// recordings of the window leave out its contents. Linux has no such protection; Electron ignores it there.
const supportsContentProtection = process.platform === "win32" || process.platform === "darwin";

function mainWindowProtected(desktop: ElectronApplication) {
  return expect.poll(() => desktop.evaluate(({ BrowserWindow }) => {
    const [window] = BrowserWindow.getAllWindows();
    return window?.isContentProtected();
  }));
}

test("the window is protected from screen capture while the startup sign-in screen shows", async ({ desktop, page }) => {
  await expect(await loginScreen(page)).toBeVisible();
  await mainWindowProtected(desktop).toBe(supportsContentProtection);

  await skipStartupLogin(page);
  await expect(page.getByRole("navigation")).toBeVisible();
  await mainWindowProtected(desktop).toBe(false);
});

test("signing in lifts the protection", async ({ desktop, page, schoolHandler }) => {
  schoolHandler.respond = fakeSchoolLogin();
  await mainWindowProtected(desktop).toBe(supportsContentProtection);

  await expect(await signInToSchool(page)).toHaveCount(0);
  await expect(page.getByRole("status")).toHaveText("Signed in to NTUST SSO");
  await mainWindowProtected(desktop).toBe(false);
});

test("the sign-in screen opened from a page protects the window until Back", async ({ desktop, page }) => {
  await skipStartupLogin(page);
  await page.getByRole("button", { name: "Calendar", exact: true }).click();
  await mainWindowProtected(desktop).toBe(false);

  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const login = await loginScreen(page);
  await expect(login).toBeVisible();
  await mainWindowProtected(desktop).toBe(supportsContentProtection);

  await login.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Calendar", exact: true })).toBeVisible();
  await mainWindowProtected(desktop).toBe(false);
});
