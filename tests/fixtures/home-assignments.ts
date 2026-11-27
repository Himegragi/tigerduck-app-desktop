import { expect, type Page } from "@playwright/test";

/** Home's "Upcoming Assignments" list, in English. */
export function upcomingAssignments(page: Page) {
  return page.getByRole("region", { name: "Upcoming Assignments", exact: true });
}

export function assignmentFilter(page: Page, name: "All" | "Ignored" | "Incomplete") {
  return upcomingAssignments(page).getByRole("group", { name: "Assignment filter" })
    .getByRole("button", { name, exact: true });
}

export function assignmentTitles(page: Page) {
  return upcomingAssignments(page).getByRole("listitem").locator(".home-assignment-title");
}

export function assignmentRow(page: Page, title: string) {
  return upcomingAssignments(page).getByRole("button", { name: new RegExp(`^${title}`) });
}

/** Right-clicks an assignment and returns its context menu. */
export async function openAssignmentMenu(page: Page, title: string) {
  await assignmentRow(page, title).click({ button: "right" });
  return page.getByRole("menu", { name: title, exact: true });
}

/** Checks the context menu entries an assignment offers, then closes the menu again. */
export async function expectAssignmentMenu(page: Page, title: string, entries: string[]) {
  const menu = await openAssignmentMenu(page, title);
  await expect(menu.getByRole("menuitem")).toHaveText(entries);
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
}

/** Chooses a context menu entry on an assignment. */
export async function chooseAssignmentMenuEntry(page: Page, title: string, entry: string) {
  const menu = await openAssignmentMenu(page, title);
  await menu.getByRole("menuitem", { name: entry, exact: true }).click();
  await menu.waitFor({ state: "hidden" });
}

/** Leaves Home and comes back, which reloads the list and refreshes it from Moodle and TigerSync. */
export async function revisitHome(page: Page) {
  const sidebar = page.getByRole("navigation", { name: "TigerDuck" });
  await sidebar.getByRole("button", { name: "Announcements", exact: true }).click();
  await sidebar.getByRole("button", { name: "Home", exact: true }).click();
}
