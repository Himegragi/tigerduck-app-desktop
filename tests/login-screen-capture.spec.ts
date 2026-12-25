import type { ElectronApplication } from "@playwright/test";
import { withDesktop } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";
import { fakeSchoolLogin } from "./fixtures/school-login";
import { loginScreen, signInToSchool, skipStartupLogin } from "./fixtures/sign-in";

test.use({
  systemLanguages: ["en-US"],
  desktop: async ({ desktopOptions }, use, testInfo) => {
    await withDesktop(use, testInfo, { ...desktopOptions, recordContentProtection: true });
  },
});

// Linux ignores the native request. There we can verify the app's calls, with no OS capture guarantee.
async function expectProtection(desktop: ElectronApplication, enabled: boolean) {
  await expect.poll(() => desktop.evaluate(({ BrowserWindow }) => {
    const [window] = BrowserWindow.getAllWindows();
    const recorded = window as typeof window & { contentProtectionRequests: boolean[] };
    return recorded.contentProtectionRequests.at(-1);
  })).toBe(enabled);
  if (process.platform === "win32" || process.platform === "darwin") {
    await expect.poll(() => desktop.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]?.isContentProtected())).toBe(enabled);
  }
}

test("the window is protected from screen capture while the startup sign-in screen shows", async ({ desktop, page }) => {
  await expect(await loginScreen(page)).toBeVisible();
  await expectProtection(desktop, true);

  await skipStartupLogin(page);
  await expect(page.getByRole("navigation")).toBeVisible();
  await expectProtection(desktop, false);
});

test("signing in lifts the protection", async ({ desktop, page, schoolHandler }) => {
  schoolHandler.respond = fakeSchoolLogin();
  await expectProtection(desktop, true);

  await expect(await signInToSchool(page)).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: /^Signed in to NTUST SSO$/ })).toBeVisible();
  await expectProtection(desktop, false);
});

test("the sign-in screen opened from a page protects the window until Back", async ({ desktop, page }) => {
  await skipStartupLogin(page);
  await page.getByRole("button", { name: "Calendar", exact: true }).click();
  await expectProtection(desktop, false);

  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const login = await loginScreen(page);
  await expect(login).toBeVisible();
  await expectProtection(desktop, true);

  await login.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Calendar", exact: true })).toBeVisible();
  await expectProtection(desktop, false);
});
