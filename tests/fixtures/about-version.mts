import { expect, type Page } from "@playwright/test";

export async function expectAboutVersion(settings: Page, versionTemplate: string, expectedVersion: string) {
  expect(versionTemplate).toContain("%1$s");
  const versionLine = versionTemplate.replace("%1$s", () => expectedVersion);
  await expect(settings.getByText(versionLine, { exact: true })).toBeVisible();
}
