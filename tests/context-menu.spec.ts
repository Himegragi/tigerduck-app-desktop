import type { Page } from "@playwright/test";
import { withDesktop } from "./fixtures/electron";
import { assignmentFilter, assignmentRow } from "./fixtures/home-assignments";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { signInToSchool } from "./fixtures/sign-in";

test.use({ systemLanguages: ["en-US"] });

/** Scroll events arrive with the next frame, so wait until those already due have been delivered. */
const scrollEventsDelivered = (page: Page) => page.evaluate(() =>
  new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));

// Only real key and wheel input here: scrolling the row into view first would hide what is tested.
for (const key of ["Shift+F10", "ContextMenu"]) {
  test(`${key} on a focused row scrolled out of view opens a menu that stays until the student scrolls`, async ({
    desktopOptions, schoolHandler, backendHandler,
  }, testInfo) => {
    schoolHandler.respond = fakeAssignmentSchool({
      // Enough rows to scroll the first one well out of the window.
      extraNetworkAssignments: Array.from({ length: 20 }, (_, index) => ({
        id: 100 + index, cmid: 5000 + index, name: `Reading ${index + 1}`, duedate: 0, nosubmissions: 0,
      })),
    });
    backendHandler.respond = fakeTeachingTerm;
    await withDesktop(async desktop => {
      const page = await desktop.firstWindow();
      await signInToSchool(page);
      await assignmentFilter(page, "All").click();
      await expect(assignmentRow(page, "Reading 20")).toBeAttached();
      const row = assignmentRow(page, "Graph traversal");
      // With no ignored assignments, All is the last filter before the first row.
      await expect(assignmentFilter(page, "Ignored")).toHaveCount(0);
      await page.keyboard.press("Tab");
      await expect(row).toBeFocused();
      await row.hover();
      await page.mouse.wheel(0, 5000);
      await expect(row).not.toBeInViewport();
      await scrollEventsDelivered(page);

      await page.keyboard.press(key);
      await scrollEventsDelivered(page);
      const menu = page.getByRole("menu", { name: "Graph traversal", exact: true });
      await expect(menu).toBeVisible();
      await expect(row).toBeInViewport({ ratio: 1 });
      const rowBox = (await row.boundingBox())!;
      const menuTop = (await menu.boundingBox())!.y;
      expect(menuTop).toBeGreaterThanOrEqual(rowBox.y);
      expect(menuTop).toBeLessThanOrEqual(rowBox.y + rowBox.height);

      await page.mouse.wheel(0, 100);
      await expect(menu).toBeHidden();
    }, testInfo, { ...desktopOptions, testKeystore: "available" });
  });
}
