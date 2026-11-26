import { expect, skipStartupLogin, test } from "./fixtures/electron";
import { test as networkTest } from "./fixtures/network";

test.use({ systemLanguages: ["nl-BE"] });

test("the desktop uses the preferred system language at launch", async ({ page }) => {
  await expect(page.getByRole("dialog", { name: "Inloggen bij studentenportaal" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "nl");
});

networkTest("navigation and page content use the same system language", async ({ page, backendHandler }) => {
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
