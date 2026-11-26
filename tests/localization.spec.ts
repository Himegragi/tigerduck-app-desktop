import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { skipStartupLogin, withDesktop } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";

test.use({ systemLanguages: ["nl-BE"] });

test("the desktop uses the preferred system language at launch", async ({ page }) => {
  await expect(page.getByRole("dialog", { name: "Inloggen bij studentenportaal" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "nl");
});

test("Settings offers every bundled locale and defaults to Follow system", async ({ page }) => {
  await skipStartupLogin(page, "Voorlopig overslaan");
  await page.getByRole("button", { name: "Instellingen" }).click();
  const picker = page.getByRole("combobox", { name: "Taal (Language)" });
  await expect(picker).toHaveValue("system");
  await expect(picker.getByRole("option").first()).toHaveText("Systeem volgen");
  await expect(picker.getByRole("option", { name: "日本語", exact: true })).toHaveAttribute("value", "ja");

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
    await page.getByRole("button", { name: "Instellingen" }).click();
    await page.getByRole("combobox", { name: "Taal (Language)" }).selectOption("en");
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
  }, testInfo, { systemLanguages, testEndpoints });

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await skipStartupLogin(page, "Skip for now");
    await page.getByRole("button", { name: "Settings" }).click();
    const picker = page.getByRole("combobox", { name: "Language" });
    await expect(picker).toHaveValue("en");
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();

    await picker.selectOption({ label: "Follow system" });
    await expect(page.getByRole("heading", { name: "Instellingen" })).toBeVisible();
  }, testInfo, { systemLanguages, testEndpoints });

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "ja");
  }, testInfo, { systemLanguages: ["ja-JP"], testEndpoints });
});

test("navigation and page content use the same system language", async ({ page, backendHandler }) => {
  backendHandler.respond = (_request, response) => {
    response.writeHead(200, { "Content-Type": "application/json" })
      .end(JSON.stringify({ items: [], next_cursor: null }));
  };
  await skipStartupLogin(page, "Voorlopig overslaan");
  const sidebar = page.getByRole("navigation", { name: "Hoofdnavigatie" });
  await sidebar.getByRole("button", { name: "Agenda" }).click();
  await expect(page.getByRole("heading", { name: "Niet ingelogd" })).toBeVisible();
  await expect(page.getByText("Log in met je schoolaccount om de agenda te bekijken.")).toBeVisible();

  await sidebar.getByRole("button", { name: "Mededelingen" }).click();
  await expect(page.getByText("Nog geen mededelingen")).toBeVisible();

  await sidebar.getByRole("button", { name: "Instellingen" }).click();
  await expect(page.getByText("Versie", { exact: true })).toBeVisible();
});

test.describe("a supported script in a secondary system language", () => {
  test.use({ systemLanguages: ["af-ZA", "zh-Hans-MY", "en"] });

  test("matches the script before trying the next preferred language", async ({ page }) => {
    await expect(page.getByRole("dialog", { name: "登录校务系统" })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "zh-Hans");
  });
});

test.describe("no supported system language", () => {
  test.use({ systemLanguages: ["af-ZA"] });

  test("uses TigerDuck's development language", async ({ page }) => {
    await expect(page.getByRole("dialog", { name: "登入校務系統" })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "zh-Hant");
  });
});
