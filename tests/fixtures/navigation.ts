import type { Page } from "@playwright/test";

/**
 * Opens a feature the default sidebar does not pin, through More, the way a student reaches it. `name` is
 * the feature's name on the More page in the app's current language.
 */
export async function openFromMore(page: Page, name: string) {
  const messages = await page.evaluate(async () => (await window.tigerDuck.getLocalization()).messages);
  await page.getByRole("navigation", { name: messages.app_name })
    .getByRole("button", { name: messages.feature_more, exact: true })
    .click();
  // Choosing More again keeps a feature already opened inside it, so step back to the list first.
  const back = page.getByRole("main").getByRole("button", { name: messages.action_back, exact: true });
  if (await back.isVisible()) await back.click();
  await page.getByRole("main").getByRole("button", { name, exact: true }).click();
}
