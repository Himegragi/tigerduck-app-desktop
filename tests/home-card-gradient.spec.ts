import type { ElectronApplication, Page } from "@playwright/test";
import { withDesktop } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";
import { withFakeTigerDuckLogin } from "./fixtures/school-login";
import { openSettings } from "./fixtures/settings";
import { signInToSchool } from "./fixtures/sign-in";
import { fakeTimetable } from "./fixtures/timetable";

test.use({ systemLanguages: ["en-US"] });

const gradient = "linear-gradient(to right, rgb(0, 122, 255), rgb(255, 45, 85))";

test.beforeEach(({ backendHandler, schoolHandler }) => {
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  schoolHandler.respond = fakeTimetable("Software Engineering");
});

/** Playwright pins pages to a light appearance; this lets a window show the app's own. */
async function showAppAppearance(window: Page) {
  await window.emulateMedia({ colorScheme: null });
  return window;
}

async function openAppearanceSettings(desktop: ElectronApplication, page: Page) {
  const settings = await showAppAppearance(await openSettings(desktop, page, "appearance"));
  // The expected colours are the light window's.
  await settings.getByRole("combobox", { name: "Color theme" }).selectOption({ label: "Light mode" });
  return settings;
}

function accentSection(settings: Page) {
  return settings.getByRole("region", { name: "Accent color", exact: true });
}

function gradientOnWidgets(settings: Page) {
  return accentSection(settings).getByRole("switch", { name: "Gradient on widgets", exact: true });
}

/** Makes the accent a blue-to-pink gradient from left to right in the custom editor. */
async function applyGradientAccent(settings: Page) {
  await accentSection(settings).getByRole("button", { name: "Custom gradient", exact: true }).click();
  const editor = settings.getByRole("dialog", { name: "Custom gradient" });
  await editor.getByRole("button", { name: "Add", exact: true }).click();
  await editor.getByLabel("Color 2", { exact: true }).fill("#ff2d55");
  await editor.getByRole("button", { name: "Left to right", exact: true }).click();
  await editor.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(editor).toBeHidden();
}

/** What each home course card is washed with: `none`, or the accent gradient behind its content. */
async function homeCardFills(page: Page) {
  const cards = [
    page.getByRole("region", { name: "Today", exact: true }),
    page.getByRole("region", { name: "Next class", exact: true }),
  ];
  return Promise.all(cards.map((card) =>
    card.evaluate((element) => getComputedStyle(element, "::before").backgroundImage)));
}

test("Gradient on widgets washes the home course cards with the accent gradient and stays on after a restart", async ({
  backendOrigin, schoolOrigin, systemLanguages,
}, testInfo) => {
  const options = {
    systemLanguages,
    testEndpoints: { backend: backendOrigin, school: schoolOrigin },
    testKeystore: "available" as const,
  };

  await withDesktop(async (desktop) => {
    const page = await showAppAppearance(await desktop.firstWindow());
    await expect(await signInToSchool(page)).toHaveCount(0);
    const settings = await openAppearanceSettings(desktop, page);
    // Like the Mac app, the switch is off by default and only works on a gradient accent.
    await expect(gradientOnWidgets(settings)).not.toBeChecked();
    await expect(gradientOnWidgets(settings)).toBeDisabled();

    await applyGradientAccent(settings);
    await expect(gradientOnWidgets(settings)).toBeEnabled();
    // A setting changed while Home is shown redraws Home once, not once more per change.
    await expect(page.getByRole("heading", { name: "Today's courses", exact: true })).toHaveCount(1);
    await expect.poll(() => homeCardFills(page)).toEqual(["none", "none"]);

    await gradientOnWidgets(settings).check();
    await expect.poll(() => homeCardFills(page)).toEqual([gradient, gradient]);
    await gradientOnWidgets(settings).uncheck();
    await expect.poll(() => homeCardFills(page)).toEqual(["none", "none"]);
    await gradientOnWidgets(settings).check();
    await expect.poll(() => homeCardFills(page)).toEqual([gradient, gradient]);
  }, testInfo, options);

  await withDesktop(async (desktop) => {
    const page = await showAppAppearance(await desktop.firstWindow());
    await expect.poll(() => homeCardFills(page)).toEqual([gradient, gradient]);
    const settings = await openAppearanceSettings(desktop, page);
    await expect(gradientOnWidgets(settings)).toBeChecked();
  }, testInfo, options);
});

test("a single accent colour leaves the home course cards plain while Gradient on widgets is on", async ({
  desktop, page,
}) => {
  await showAppAppearance(page);
  await expect(await signInToSchool(page)).toHaveCount(0);
  const settings = await openAppearanceSettings(desktop, page);
  await applyGradientAccent(settings);
  await gradientOnWidgets(settings).check();
  await expect.poll(() => homeCardFills(page)).toEqual([gradient, gradient]);

  await accentSection(settings).getByRole("button", { name: "Blue", exact: true }).click();
  // The Mac app keeps the choice but greys the switch out until the accent is a gradient again.
  await expect(gradientOnWidgets(settings)).toBeDisabled();
  await expect(gradientOnWidgets(settings)).toBeChecked();
  await expect.poll(() => homeCardFills(page)).toEqual(["none", "none"]);

  await applyGradientAccent(settings);
  await expect(gradientOnWidgets(settings)).toBeEnabled();
  await expect.poll(() => homeCardFills(page)).toEqual([gradient, gradient]);
});
