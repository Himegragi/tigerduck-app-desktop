import { withDesktop } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";
import { fakeSchoolLogin, withFakeTigerDuckLogin } from "./fixtures/school-login";
import { loginScreen, signInToSchool } from "./fixtures/sign-in";

const link = "tigerduck://share/classtable/1KNTO5SJB234O09283J89PYINHMLGU86XQH3K2WVREW0CHIZS78";

test.use({ systemLanguages: ["en-US"] });

test.beforeEach(({ schoolHandler, backendHandler }) => {
  schoolHandler.respond = fakeSchoolLogin();
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
});

test("a signed-out share link waits through a refused login and resumes at import confirmation", async ({
  desktopOptions,
}, testInfo) => {
  await withDesktop(async app => {
    const page = await app.firstWindow();
    const preview = page.getByRole("dialog", { name: "Add class table" });
    const login = await signInToSchool(page, { password: "incorrect" });
    await expect(login.getByRole("alert")).toBeVisible();
    await expect(preview).toHaveCount(0);

    await signInToSchool(page);
    await expect(preview.getByRole("textbox", { name: "Nickname" })).toHaveValue("B00015999");
    await expect(preview).toContainText("115-1");
    await expect(preview.getByRole("button", { name: "Import", exact: true })).toBeEnabled();
  }, testInfo, { ...desktopOptions, launchArgs: [link] });
});

test("a signed-out pen-pal link resumes at the phone-pairing prompt after sign-in", async ({
  desktopOptions,
}, testInfo) => {
  const penpalLink = "tigerduck://share/penpal/01ARZ3NDEKTSV4RRFFQ69G5FAV";
  await withDesktop(async app => {
    const page = await app.firstWindow();
    const pairing = page.getByRole("dialog", { name: "Pair pen pals on your phone instead" });
    await expect(pairing).toHaveCount(0);
    await signInToSchool(page);
    await expect(pairing).toBeVisible();
    await expect(pairing.getByRole("textbox")).toHaveCount(0);
    await pairing.getByRole("button", { name: "Confirm" }).click();
    await expect(pairing).toBeHidden();
    await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
    await expect(page.getByRole("button", { name: "Add class table" })).toBeVisible();
    expect(await page.evaluate(() => window.tigerDuck.getImportedTimetables())).toEqual([]);
  }, testInfo, { ...desktopOptions, launchArgs: [penpalLink] });
});

test("quitting before login discards the pending share link", async ({ desktopOptions }, testInfo) => {
  await withDesktop(async app => {
    await expect(await loginScreen(await app.firstWindow())).toBeVisible();
  }, testInfo, { ...desktopOptions, launchArgs: [link] });

  await withDesktop(async app => {
    const page = await app.firstWindow();
    await expect(await signInToSchool(page)).toHaveCount(0);
    await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
    await expect(page.getByRole("button", { name: "Add class table" })).toBeVisible();
    await expect(page.getByRole("dialog", { name: "Add class table" })).toHaveCount(0);
  }, testInfo, desktopOptions);
});
