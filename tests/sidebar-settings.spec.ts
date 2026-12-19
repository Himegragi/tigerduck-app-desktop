import type { ElectronApplication, Page } from "@playwright/test";
import { withDesktop } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";
import { fakeSchoolLogin, withFakeTigerDuckLogin } from "./fixtures/school-login";
import { signInToSchool, skipStartupLogin } from "./fixtures/sign-in";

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
  await expect(pinned).toHaveText(["Home", "Class table", "Calendar", "Scores", "Announcements"]);
  await expect(availableList(settings).getByRole("listitem")).toHaveText(["Information System"]);

  await expect(pinned.first().getByRole("button", { name: "Move up" })).toBeDisabled();
  await expect(pinned.first().getByRole("button", { name: "Move down" })).toBeEnabled();
  await expect(pinned.last().getByRole("button", { name: "Move down" })).toBeDisabled();
  await expect(pinned.last().getByRole("button", { name: "Remove from sidebar" })).toBeEnabled();

  await pinned.filter({ hasText: "Announcements" }).getByRole("button", { name: "Remove from sidebar" }).click();
  await expect(availableList(settings).getByRole("listitem")).toHaveText(["Announcements", "Information System"]);
  await expect(availableList(settings).getByRole("listitem").filter({ hasText: "Announcements" })
    .getByRole("button", { name: "Pin to sidebar" })).toBeEnabled();
});

test("sidebar customizations survive relaunch and Scores can still be opened from More or pinned from Settings", async ({
  desktopOptions,
}, testInfo) => {
  const edited = ["Calendar", "Home", "Class table"];
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await skipStartupLogin(page);
    const settings = await openSidebarSettings(desktop, page);
    const pinned = pinnedList(settings).getByRole("listitem");

    // Pinning a previously removed feature adds it at the end.
    await pinned.filter({ hasText: "Class table" }).getByRole("button", { name: "Remove from sidebar" }).click();
    await expect(mainSidebar(page).getByRole("button")).toHaveText([
      "Home", "Calendar", "Scores", "Announcements", "More", "Settings",
    ]);
    await availableList(settings).getByRole("listitem").filter({ hasText: "Class table" })
      .getByRole("button", { name: "Pin to sidebar" }).click();
    await expect(pinned).toHaveText(["Home", "Calendar", "Scores", "Announcements", "Class table"]);
    await expect(availableList(settings).getByRole("listitem")).toHaveText(["Information System"]);
    await expect(mainSidebar(page).getByRole("button")).toHaveText([
      "Home", "Calendar", "Scores", "Announcements", "Class table", "More", "Settings",
    ]);

    await availableList(settings).getByRole("listitem").filter({ hasText: "Information System" })
      .getByRole("button", { name: "Pin to sidebar" }).click();
    await expect(settings.getByText("Every feature is already pinned.")).toBeVisible();
    for (const feature of ["Scores", "Information System"]) {
      await pinned.filter({ hasText: feature }).getByRole("button", { name: "Remove from sidebar" }).click();
    }

    await pinned.filter({ hasText: "Calendar" }).getByRole("button", { name: "Move up" }).click();
    await expect(pinned).toHaveText(["Calendar", "Home", "Announcements", "Class table"]);
    await pinned.filter({ hasText: "Home" }).getByRole("button", { name: "Move down" }).click();
    await expect(pinned).toHaveText(["Calendar", "Announcements", "Home", "Class table"]);
    await pinned.filter({ hasText: "Announcements" }).getByRole("button", { name: "Move down" }).click();
    await pinned.filter({ hasText: "Announcements" }).getByRole("button", { name: "Move down" }).click();
    await expect(pinned).toHaveText(["Calendar", "Home", "Class table", "Announcements"]);
    await pinned.filter({ hasText: "Announcements" }).getByRole("button", { name: "Remove from sidebar" }).click();
    await expect(pinned).toHaveText(edited);
    await expect(availableList(settings).getByRole("listitem")).toHaveText(["Scores", "Announcements", "Information System"]);
    await expect(mainSidebar(page).getByRole("button")).toHaveText([...edited, "More", "Settings"]);
  }, testInfo, desktopOptions);

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await skipStartupLogin(page);
    const sidebar = mainSidebar(page);
    await expect(sidebar.getByRole("button")).toHaveText([...edited, "More", "Settings"]);

    await desktop.evaluate(({ shell }) => { shell.openExternal = async () => {}; });
    const main = page.getByRole("main");
    // Skipping sign-in opens the unpinned Announcements inside More.
    await main.getByRole("button", { name: "Back", exact: true }).click();
    await main.getByRole("region", { name: "Academic" }).getByRole("button", { name: "Scores", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Academic Record");

    const settings = await openSidebarSettings(desktop, page);
    await expect(pinnedList(settings).getByRole("listitem")).toHaveText(edited);
    await availableList(settings).getByRole("listitem").filter({ hasText: "Scores" })
      .getByRole("button", { name: "Pin to sidebar" }).click();
    await expect(sidebar.getByRole("button")).toHaveText([...edited, "Scores", "More", "Settings"]);
  }, testInfo, desktopOptions);
});

test("removing the page the main window shows selects the first pinned feature, or More once nothing is pinned", async ({
  desktop,
  page,
}) => {
  await skipStartupLogin(page);
  const sidebar = mainSidebar(page);
  const title = page.getByRole("heading", { level: 1 });
  await sidebar.getByRole("button", { name: "Calendar", exact: true }).click();
  await expect(title).toHaveText("Calendar");
  const settings = await openSidebarSettings(desktop, page);
  const pinned = pinnedList(settings).getByRole("listitem");

  await pinned.filter({ hasText: "Calendar" }).getByRole("button", { name: "Remove from sidebar" }).click();
  await expect(title).toHaveText("Home");
  await expect(sidebar.getByRole("button", { name: "Home", exact: true })).toHaveAttribute("aria-current", "page");

  // Removing a page the main window is not showing leaves it where it is.
  await pinned.filter({ hasText: "Class table" }).getByRole("button", { name: "Remove from sidebar" }).click();
  await expect(sidebar.getByRole("button")).toHaveText(["Home", "Scores", "Announcements", "More", "Settings"]);
  await expect(title).toHaveText("Home");

  await pinned.filter({ hasText: "Scores" }).getByRole("button", { name: "Remove from sidebar" }).click();
  await pinned.filter({ hasText: "Home" }).getByRole("button", { name: "Remove from sidebar" }).click();
  await expect(title).toHaveText("Announcements");
  await pinned.filter({ hasText: "Announcements" }).getByRole("button", { name: "Remove from sidebar" }).click();
  await expect(title).toHaveText("More");
  await expect(sidebar.getByRole("button", { name: "More", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(sidebar.getByRole("button")).toHaveText(["More", "Settings"]);
  await expect(pinnedList(settings)).toHaveCount(0);
  await expect(settings.getByText("Nothing pinned. Add a feature from the right.")).toBeVisible();
});

test.describe("at launch", () => {
  test.beforeEach(({ backendHandler, schoolHandler }) => {
    backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
    schoolHandler.respond = fakeSchoolLogin();
  });

  function launchOptions(backendOrigin: string, schoolOrigin: string, systemLanguages: string[] | null) {
    return {
      systemLanguages,
      testEndpoints: { backend: backendOrigin, school: schoolOrigin },
      testKeystore: "available" as const,
    };
  }

  function shownPage(page: Page) {
    return page.getByRole("heading", { level: 1 });
  }

  test("like the Mac app, a customised sidebar opens on More, and restoring the default order shows its first feature", async ({
    backendOrigin, schoolOrigin, systemLanguages,
  }, testInfo) => {
    const options = launchOptions(backendOrigin, schoolOrigin, systemLanguages);
    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      await expect(await signInToSchool(page)).toHaveCount(0);
      const settings = await openSidebarSettings(desktop, page);
      await pinnedList(settings).getByRole("listitem").filter({ hasText: "Class table" })
        .getByRole("button", { name: "Move up" }).click();
      await expect(mainSidebar(page).getByRole("button")).toHaveText([
        "Class table", "Home", "Calendar", "Scores", "Announcements", "More", "Settings",
      ]);
    }, testInfo, options);

    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      await expect(page.getByRole("status").filter({ hasText: /^Signed in to NTUST SSO$/ })).toBeVisible();
      await expect(shownPage(page)).toHaveText("More");
      await expect(mainSidebar(page).getByRole("button", { name: "More", exact: true }))
        .toHaveAttribute("aria-current", "page");

      const settings = await openSidebarSettings(desktop, page);
      await pinnedList(settings).getByRole("listitem").filter({ hasText: "Class table" })
        .getByRole("button", { name: "Move down" }).click();
      await expect(shownPage(page)).toHaveText("Home");
    }, testInfo, options);

    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      await expect(page.getByRole("status").filter({ hasText: /^Signed in to NTUST SSO$/ })).toBeVisible();
      await expect(shownPage(page)).toHaveText("Home");
    }, testInfo, options);
  });

  test("like the Mac app, a sidebar left with nothing pinned comes back with the defaults on the next launch", async ({
    backendOrigin, schoolOrigin, systemLanguages,
  }, testInfo) => {
    const options = launchOptions(backendOrigin, schoolOrigin, systemLanguages);
    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      await expect(await signInToSchool(page)).toHaveCount(0);
      const settings = await openSidebarSettings(desktop, page);
      const pinned = pinnedList(settings).getByRole("listitem");
      for (const feature of ["Home", "Class table", "Calendar", "Scores", "Announcements"]) {
        await pinned.filter({ hasText: feature }).getByRole("button", { name: "Remove from sidebar" }).click();
      }
      await expect(mainSidebar(page).getByRole("button")).toHaveText(["More", "Settings"]);
    }, testInfo, options);

    await withDesktop(async (desktop) => {
      const page = await desktop.firstWindow();
      await expect(page.getByRole("status").filter({ hasText: /^Signed in to NTUST SSO$/ })).toBeVisible();
      await expect(mainSidebar(page).getByRole("button")).toHaveText([
        "Home", "Class table", "Calendar", "Scores", "Announcements", "More", "Settings",
      ]);
      await expect(shownPage(page)).toHaveText("Home");

      // The defaults stay for this launch when another setting changes.
      const settings = await openSidebarSettings(desktop, page);
      await settings.getByRole("tab", { name: "Appearance" }).click();
      await settings.getByRole("combobox", { name: "Color theme" }).selectOption({ label: "Dark mode" });
      await expect.poll(() => desktop.evaluate(({ nativeTheme }) => nativeTheme.themeSource)).toBe("dark");
      await settings.getByRole("tab", { name: "Sidebar" }).click();
      await pinnedList(settings).getByRole("listitem").filter({ hasText: "Home" })
        .getByRole("button", { name: "Move down" }).click();
      await expect(mainSidebar(page).getByRole("button")).toHaveText([
        "Class table", "Home", "Calendar", "Scores", "Announcements", "More", "Settings",
      ]);
    }, testInfo, options);
  });
});
