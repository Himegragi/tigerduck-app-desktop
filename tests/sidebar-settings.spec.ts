import type { ElectronApplication, Page } from "@playwright/test";
import { withDesktop } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";
import { skipStartupLogin } from "./fixtures/sign-in";

test.use({ systemLanguages: ["en-US"] });

async function openSidebarSettings(desktop: ElectronApplication, page: Page) {
  const opened = desktop.waitForEvent("window");
  await page.keyboard.press("Control+Comma");
  const settings = await opened;
  await settings.waitForLoadState();
  await settings.getByRole("tab", { name: "Sidebar" }).click();
  return settings;
}

function pinnedList(settings: Page) {
  return settings.getByRole("list", { name: "Pinned" });
}

function availableList(settings: Page) {
  return settings.getByRole("list", { name: "Available" });
}

function mainSidebar(page: Page) {
  return page.getByRole("navigation", { name: "TigerDuck" });
}

test("the Sidebar tab lists the pinned features in sidebar order and the rest as available, like the Mac app", async ({
  desktop,
  page,
}) => {
  await skipStartupLogin(page);
  const settings = await openSidebarSettings(desktop, page);
  const panel = settings.getByRole("tabpanel");

  await expect(panel.getByText(
    "Choose which features appear in the sidebar and what order they show in. Settings is always available at the bottom of the sidebar.",
  )).toBeVisible();
  const pinned = pinnedList(settings).getByRole("listitem");
  await expect(pinned).toHaveText(["Home", "Class table", "Calendar", "Announcements"]);
  await expect(availableList(settings).getByRole("listitem")).toHaveText(["Assignments"]);

  await expect(pinned.first().getByRole("button", { name: "Move up" })).toBeDisabled();
  await expect(pinned.first().getByRole("button", { name: "Move down" })).toBeEnabled();
  await expect(pinned.last().getByRole("button", { name: "Move down" })).toBeDisabled();
  await expect(pinned.last().getByRole("button", { name: "Remove from sidebar" })).toBeEnabled();
  await expect(availableList(settings).getByRole("button", { name: "Pin to sidebar" })).toBeEnabled();
});

test("pinning, moving and removing in Settings update the main sidebar at once and survive a relaunch", async ({
  systemLanguages,
}, testInfo) => {
  const edited = ["Calendar", "Home", "Class table", "Assignments"];
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await skipStartupLogin(page);
    const settings = await openSidebarSettings(desktop, page);
    const pinned = pinnedList(settings).getByRole("listitem");

    await availableList(settings).getByRole("listitem").filter({ hasText: "Assignments" })
      .getByRole("button", { name: "Pin to sidebar" }).click();
    await expect(pinned).toHaveText(["Home", "Class table", "Calendar", "Announcements", "Assignments"]);
    await expect(availableList(settings)).toHaveCount(0);
    await expect(settings.getByText("Every feature is already pinned.")).toBeVisible();
    await expect(mainSidebar(page).getByRole("button")).toHaveText([
      "Home", "Class table", "Calendar", "Announcements", "Assignments", "More", "Settings",
    ]);

    const calendar = pinned.filter({ hasText: "Calendar" });
    await calendar.getByRole("button", { name: "Move up" }).click();
    await expect(pinned).toHaveText(["Home", "Calendar", "Class table", "Announcements", "Assignments"]);
    await calendar.getByRole("button", { name: "Move up" }).click();
    await expect(pinned).toHaveText(["Calendar", "Home", "Class table", "Announcements", "Assignments"]);
    await pinned.filter({ hasText: "Announcements" }).getByRole("button", { name: "Move down" }).click();
    await pinned.filter({ hasText: "Announcements" }).getByRole("button", { name: "Remove from sidebar" }).click();
    await expect(pinned).toHaveText(edited);
    await expect(availableList(settings).getByRole("listitem")).toHaveText(["Announcements"]);
    await expect(mainSidebar(page).getByRole("button")).toHaveText([...edited, "More", "Settings"]);
  }, testInfo, { systemLanguages });

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await skipStartupLogin(page);
    await expect(mainSidebar(page).getByRole("button")).toHaveText([...edited, "More", "Settings"]);
    const settings = await openSidebarSettings(desktop, page);
    await expect(pinnedList(settings).getByRole("listitem")).toHaveText(edited);
  }, testInfo, { systemLanguages });
});
