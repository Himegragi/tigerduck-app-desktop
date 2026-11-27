import type { Page } from "@playwright/test";
import { skipStartupLogin, withDesktop } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";
import { fakePassword, fakeSchoolLogin, fakeStudentId, withFakeTigerDuckLogin } from "./fixtures/school-login";

test.use({ systemLanguages: ["en-US"] });

test.beforeEach(({ backendHandler, schoolHandler }) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  schoolHandler.respond = fakeSchoolLogin();
});

async function signIn(page: Page) {
  const dialog = page.getByRole("dialog", { name: "Sign in to school system" });
  await dialog.getByLabel("Student ID", { exact: true }).fill(fakeStudentId);
  await dialog.getByLabel("Password", { exact: true }).fill(fakePassword);
  await dialog.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

function homeButton(page: Page) {
  return page.getByRole("navigation").getByRole("button", { name: "Home", exact: true });
}

test("Home is the first sidebar item and a signed-in student opens on it, also after a relaunch", async ({
  backendOrigin, schoolOrigin, systemLanguages,
}, testInfo) => {
  const options = {
    systemLanguages,
    testEndpoints: { backend: backendOrigin, school: schoolOrigin },
    testKeystore: "available" as const,
  };
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await signIn(page);
    await expect(page.getByRole("navigation").getByRole("button").first()).toHaveAccessibleName("Home");
    await expect(homeButton(page)).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Home");
  }, testInfo, options);

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(page.getByRole("status")).toHaveText("Signed in to NTUST SSO");
    await expect(homeButton(page)).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Home");
  }, testInfo, options);
});

test("the Home greeting follows the Taipei time of day, including the boundary minutes", async ({ page }) => {
  const greetings = [
    ["2026-03-02T04:59:00+08:00", "Good evening"],
    ["2026-03-02T05:00:00+08:00", "Good morning"],
    ["2026-03-02T11:59:00+08:00", "Good morning"],
    ["2026-03-02T12:00:00+08:00", "Good afternoon"],
    ["2026-03-02T17:59:00+08:00", "Good afternoon"],
    ["2026-03-02T18:00:00+08:00", "Good evening"],
    ["2026-03-02T23:59:00+08:00", "Good evening"],
  ] as const;
  // Run the renderer outside Taipei so the greeting must convert to Taipei time itself.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setTimezoneOverride", { timezoneId: "UTC" });
  await page.clock.setFixedTime(greetings[0][0]);
  await page.reload();
  await skipStartupLogin(page, "Skip for now");

  for (const [time, greeting] of greetings) {
    await page.clock.setFixedTime(time);
    await page.getByRole("navigation").getByRole("button", { name: "Announcements", exact: true }).click();
    await homeButton(page).click();
    await expect(page.getByRole("heading", { level: 2 }).first(), time).toHaveText(greeting);
  }
});

test("a signed-out student sees on Home that sign-in is required and can sign in from there", async ({ page }) => {
  await skipStartupLogin(page, "Skip for now");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Announcements");
  await homeButton(page).click();

  await expect(page.getByRole("heading", { name: "Not signed in", exact: true })).toBeVisible();
  await expect(page.getByText("Please sign in to use this feature", { exact: true })).toBeVisible();
  await page.getByRole("main").getByRole("button", { name: "Sign in", exact: true }).click();
  await signIn(page);

  await expect(page.getByRole("status")).toHaveText("Signed in to NTUST SSO");
  await expect(homeButton(page)).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { name: "Not signed in", exact: true })).toHaveCount(0);
});

test.describe("Traditional Chinese", () => {
  test.use({ systemLanguages: ["zh-TW"] });

  test("Home and its greeting use the Apple app's Traditional Chinese wording", async ({ page }) => {
    await page.clock.setFixedTime("2026-03-02T09:00:00+08:00");
    await skipStartupLogin(page, "暫時跳過");
    await page.getByRole("navigation").getByRole("button", { name: "首頁", exact: true }).click();

    await expect(page.getByRole("heading", { level: 1 })).toHaveText("首頁");
    await expect(page.getByRole("heading", { name: "早安", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "尚未登入", exact: true })).toBeVisible();
  });
});
