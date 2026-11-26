import { expect, test } from "./fixtures/electron";

test.use({ systemLanguages: ["nl-BE"] });

test("the desktop uses the preferred system language at launch", async ({ page }) => {
  await expect(page.getByRole("heading", { name: "Rooster" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "nl");
});

test("navigation and page content use the same system language", async ({ page }) => {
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
    await expect(page.getByRole("heading", { name: "课表" })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "zh-Hans");
  });
});

test.describe("no supported system language", () => {
  test.use({ systemLanguages: ["af-ZA"] });

  test("uses TigerDuck's development language", async ({ page }) => {
    await expect(page.getByRole("heading", { name: "課表" })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "zh-Hant");
  });
});
