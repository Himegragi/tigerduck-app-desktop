import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/network";
import { openSettings } from "./fixtures/settings";
import { signInToSchool, skipStartupLogin } from "./fixtures/sign-in";
import { fakeTimetable } from "./fixtures/timetable";

test.use({ systemLanguages: ["en-US"] });

async function signInToClassTable(page: Page) {
  await expect(await signInToSchool(page)).toHaveCount(0);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
}

test("Essential information is always on and cannot be turned off", async ({ desktop, page, schoolHandler }) => {
  schoolHandler.respond = fakeTimetable("Software Engineering");
  await signInToClassTable(page);

  const settings = await openSettings(desktop, page, "tigersync");
  const essential = settings.getByRole("switch", { name: "Essential information", exact: true });
  await expect(essential).toBeChecked();
  await expect(essential).toBeDisabled();
  await expect(essential).toHaveAccessibleDescription("Semester dates, the calendar, and announcements.");
  await settings.getByRole("switch", { name: "Sync course information" }).click();
  await expect(settings.getByRole("switch", { name: "Sync course information" })).not.toBeChecked();
  await expect(essential).toBeChecked();
  await expect(essential).toBeDisabled();
});

test("the TigerSync links open the TigerSync, privacy policy and delete account pages", async ({ desktop, page }) => {
  await desktop.evaluate(({ shell }) => {
    const opened: string[] = [];
    Reflect.set(shell, "testOpened", opened);
    shell.openExternal = async (url) => { opened.push(url); };
  });
  await skipStartupLogin(page);

  const settings = await openSettings(desktop, page, "tigersync");
  await expect(settings.getByRole("switch", { name: "Essential information", exact: true })).toBeChecked();
  await settings.getByRole("button", { name: "Learn more about TigerSync", exact: true }).click();
  await settings.getByRole("button", { name: "Privacy Policy", exact: true }).click();
  await settings.getByRole("button", { name: "Delete Account", exact: true }).click();
  await expect.poll(() => desktop.evaluate(({ shell }) => Reflect.get(shell, "testOpened"))).toEqual([
    "https://tigerduck.app/tigersync",
    "https://tigerduck.app/privacy-policy",
    "https://tigerduck.app/delete-account",
  ]);
});
