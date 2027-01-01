import type { ElectronApplication, Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { version } from "../package.json";
import { courseLanguage } from "../src/shared/course-overrides";
import { withDesktop } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";
import { loginScreen, skipStartupLogin } from "./fixtures/sign-in";

test.use({ systemLanguages: ["nl-BE"] });

test("Cantonese uses Chinese course names", () => {
  expect(courseLanguage("yue-HK")).toBe("zh");
});

async function openSettings(desktop: ElectronApplication, page: Page) {
  const opened = desktop.waitForEvent("window");
  await page.keyboard.press("Control+Comma");
  const settings = await opened;
  await settings.waitForLoadState();
  return settings;
}

test("the desktop uses the preferred system language at launch", async ({ page }) => {
  const login = await loginScreen(page);
  await expect(login.getByRole("button", { name: "Voorlopig overslaan", exact: true })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "nl");
});

test("Settings offers every bundled locale and defaults to Follow system", async ({ desktop, page }) => {
  await skipStartupLogin(page, "Voorlopig overslaan");
  const settings = await openSettings(desktop, page);
  const picker = settings.getByRole("combobox", { name: "Taal (Language)" });
  await expect(picker).toHaveValue("system");
  await expect(picker.getByRole("option").first()).toHaveText("Systeem volgen (Reserve Engels)");
  await expect(picker.getByRole("option", { name: "日本語", exact: true })).toHaveAttribute("value", "ja");
  await expect(picker.getByRole("option", { name: "Français", exact: true })).toHaveAttribute("value", "fr");

  const catalog = JSON.parse(await readFile(resolve(__dirname, "../dist/main/localizations.json"), "utf8"));
  const options = await picker.getByRole("option").evaluateAll((elements) =>
    elements.map((element) => (element as HTMLOptionElement).value).sort(),
  );
  expect(options).toEqual(["system", ...Object.keys(catalog)].sort());
});

test("choosing an app language updates the interface and survives a relaunch", async ({ systemLanguages, backendOrigin, schoolOrigin }, testInfo) => {
  const testEndpoints = { backend: backendOrigin, school: schoolOrigin };
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await skipStartupLogin(page, "Voorlopig overslaan");
    const settings = await openSettings(desktop, page);
    await settings.getByRole("combobox", { name: "Taal (Language)" }).selectOption("en");
    await expect(settings.getByRole("tab", { name: "General" })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
  }, testInfo, { systemLanguages, testEndpoints });

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await skipStartupLogin(page, "Skip for now");
    const settings = await openSettings(desktop, page);
    const picker = settings.getByRole("combobox", { name: "Language" });
    await expect(picker).toHaveValue("en");
    await expect(settings.getByRole("tab", { name: "General" })).toBeVisible();

    await picker.selectOption({ label: "Follow system (Fallback English)" });
    await expect(settings.getByRole("tab", { name: "Algemeen" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "TigerDuck" }).getByRole("button", { name: "Instellingen" }))
      .toBeVisible();
  }, testInfo, { systemLanguages, testEndpoints });

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(await loginScreen(page)).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "ja");
  }, testInfo, { systemLanguages: ["ja-JP"], testEndpoints });
});

test("navigation and page content use the same system language", async ({ desktop, page }) => {
  await skipStartupLogin(page, "Voorlopig overslaan");
  const sidebar = page.getByRole("navigation", { name: "TigerDuck" });
  await sidebar.getByRole("button", { name: "Agenda" }).click();
  await expect(page.getByRole("heading", { name: "Niet ingelogd" })).toBeVisible();
  await expect(page.getByText("Log in om deze functie te gebruiken")).toBeVisible();

  await sidebar.getByRole("button", { name: "Mededelingen" }).click();
  await expect(page.getByText("Log in om mededelingen te bekijken")).toBeVisible();

  const opened = desktop.waitForEvent("window");
  await sidebar.getByRole("button", { name: "Instellingen" }).click();
  const settings = await opened;
  await settings.getByRole("tab", { name: "Over", exact: true }).click();
  await expect(settings.getByText(`Versie ${version}`, { exact: true })).toBeVisible();
});

test.describe("a supported script in a secondary system language", () => {
  test.use({ systemLanguages: ["af-ZA", "zh-Hans-MY", "en"] });

  test("matches the script before trying the next preferred language", async ({ page }) => {
    const login = await loginScreen(page);
    await expect(login.getByRole("button", { name: "暂时跳过", exact: true })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "zh-Hans");
  });
});

test.describe("Traditional Chinese region alias", () => {
  test.use({ systemLanguages: ["zh-TW"] });

  test("uses Traditional Chinese text for the Taiwan alias", async ({ page }) => {
    const login = await loginScreen(page);
    await expect(login.getByRole("button", { name: "暫時跳過", exact: true })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "zh-TW");
  });
});

test.describe("no supported system language", () => {
  test.use({ systemLanguages: ["af-ZA"] });

  test("falls back to English like the Mac app", async ({ page }) => {
    const login = await loginScreen(page);
    await expect(login.getByRole("button", { name: "Skip for now", exact: true })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
  });
});
