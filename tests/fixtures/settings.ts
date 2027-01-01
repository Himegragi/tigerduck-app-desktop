import type { ElectronApplication, Page } from "@playwright/test";
import { signInToSchool } from "./sign-in";

// Every spec reaches the settings window through these helpers, so a change to how that window
// opens or how its tabs are named is a change to this file only.

const tabLabels = {
  general: "desktop_settings_tab_general",
  appearance: "desktop_settings_tab_appearance",
  account: "settings_section_account",
  tigersync: "cloud_sync_title",
  about: "settings_section_about",
  other: "settings_section_other_settings",
} as const;

export type SettingsTab = keyof typeof tabLabels;

function isSettingsWindow(window: Page) {
  return new URL(window.url()).pathname.endsWith("/settings.html");
}

async function appMessages(page: Page) {
  return page.evaluate(async () => (await window.tigerDuck.getLocalization()).messages);
}

/**
 * Opens the settings window with Ctrl+, from `page` (or brings it back) and selects `tab`. The tab's
 * sections are always freshly loaded: when `tab` is already selected, the helper leaves it and comes
 * back, as a student leaving and returning to a settings page would.
 */
export async function openSettings(desktop: ElectronApplication, page: Page, tab?: SettingsTab): Promise<Page> {
  let settings = desktop.windows().find(isSettingsWindow);
  if (settings) {
    await page.keyboard.press("Control+Comma");
  } else {
    const opened = desktop.waitForEvent("window", { predicate: isSettingsWindow });
    await page.keyboard.press("Control+Comma");
    settings = await opened;
  }
  await settings.waitForLoadState();
  if (tab) {
    const messages = await appMessages(settings);
    const selectTab = (name: SettingsTab) =>
      settings.getByRole("tab", { name: messages[tabLabels[name]], exact: true }).click();
    const target = settings.getByRole("tab", { name: messages[tabLabels[tab]], exact: true });
    if (await target.getAttribute("aria-selected") === "true") await selectTab(tab === "general" ? "about" : "general");
    await selectTab(tab);
  }
  return settings;
}

/** Signs in to the school from the settings window's Account tab. Returns the settings window. */
export async function signInFromSettings(desktop: ElectronApplication, page: Page) {
  const settings = await openSettings(desktop, page, "account");
  const messages = await appMessages(settings);
  await settings.getByRole("button", { name: messages.action_sign_in, exact: true }).click();
  await signInToSchool(settings);
  return settings;
}

/** The Sign out button on the settings window's Account tab. */
export async function signOutButton(desktop: ElectronApplication, page: Page) {
  const settings = await openSettings(desktop, page, "account");
  const messages = await appMessages(settings);
  return settings.getByRole("button", { name: messages.action_sign_out, exact: true });
}

/** Signs out from the settings window's Account tab. Returns the settings window. */
export async function signOutInSettings(desktop: ElectronApplication, page: Page) {
  const button = await signOutButton(desktop, page);
  await button.click();
  return button.page();
}
