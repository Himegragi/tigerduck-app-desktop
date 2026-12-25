import type { ElectronApplication, Page } from "@playwright/test";
import { withDesktop } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";
import { fakeSchoolLogin, withFakeTigerDuckLogin } from "./fixtures/school-login";
import { signInToSchool } from "./fixtures/sign-in";

test.use({ systemLanguages: ["en-US"] });

async function openSettings(desktop: ElectronApplication, page: Page) {
  const opened = desktop.waitForEvent("window");
  await page.keyboard.press("Control+Comma");
  const settings = await opened;
  await settings.waitForLoadState();
  return settings;
}

function showFullDueDate(settings: Page) {
  return settings.getByRole("region", { name: "Home", exact: true })
    .getByRole("switch", { name: "Show full due date", exact: true });
}

function purpleAccent(settings: Page) {
  return settings.getByRole("region", { name: "Accent color" }).getByRole("button", { name: "Purple" });
}

function mainSidebar(page: Page) {
  return page.getByRole("navigation", { name: "TigerDuck" });
}

test("several device settings changed in one launch all come back after a relaunch", async ({
  backendHandler, schoolHandler, backendOrigin, schoolOrigin, systemLanguages,
}, testInfo) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  schoolHandler.respond = fakeSchoolLogin();
  const options = {
    systemLanguages,
    testEndpoints: { backend: backendOrigin, school: schoolOrigin },
    testKeystore: "available" as const,
  };
  const reordered = ["Class table", "Home", "Calendar", "Scores", "Announcements", "More", "Settings"];

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(await signInToSchool(page)).toHaveCount(0);
    const settings = await openSettings(desktop, page);

    await settings.getByRole("tab", { name: "General", exact: true }).click();
    await settings.getByRole("switch", { name: "Use English course abbreviations" }).uncheck();
    await settings.getByRole("switch", { name: "Show all periods" }).check();
    await showFullDueDate(settings).check();
    await expect(showFullDueDate(settings)).toBeChecked();

    await settings.getByRole("tab", { name: "Appearance" }).click();
    await purpleAccent(settings).click();
    await expect(purpleAccent(settings)).toHaveAttribute("aria-pressed", "true");
    await settings.getByRole("combobox", { name: "Color theme" }).selectOption({ label: "Dark mode" });
    await expect.poll(() => desktop.evaluate(({ nativeTheme }) => nativeTheme.themeSource)).toBe("dark");

    await settings.getByRole("tab", { name: "Sidebar" }).click();
    await settings.getByRole("list", { name: "Pinned" }).getByRole("listitem").filter({ hasText: "Class table" })
      .getByRole("button", { name: "Move up" }).click();
    await expect(mainSidebar(page).getByRole("button")).toHaveText(reordered);

    // The earlier changes still hold in this launch after the later ones.
    await settings.getByRole("tab", { name: "General", exact: true }).click();
    await expect(showFullDueDate(settings)).toBeChecked();
    await settings.getByRole("tab", { name: "Appearance" }).click();
    await expect(purpleAccent(settings)).toHaveAttribute("aria-pressed", "true");
  }, testInfo, options);

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(page.getByRole("status").filter({ hasText: /^Signed in to NTUST SSO$/ })).toBeVisible();
    await expect(mainSidebar(page).getByRole("button")).toHaveText(reordered);
    await expect.poll(() => desktop.evaluate(({ nativeTheme }) => nativeTheme.themeSource)).toBe("dark");

    const settings = await openSettings(desktop, page);
    await settings.getByRole("tab", { name: "General", exact: true }).click();
    await expect(showFullDueDate(settings)).toBeChecked();
    await expect(settings.getByRole("switch", { name: "Show all periods" })).toBeChecked();
    await expect(settings.getByRole("switch", { name: "Use English course abbreviations" })).not.toBeChecked();
    await settings.getByRole("tab", { name: "Appearance" }).click();
    await expect(purpleAccent(settings)).toHaveAttribute("aria-pressed", "true");
    await expect(settings.getByRole("combobox", { name: "Color theme" })).toHaveValue("dark");
  }, testInfo, options);
});
