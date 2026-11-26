import type { Page } from "@playwright/test";
import { readFile, stat } from "node:fs/promises";
import { withDesktop } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";
import { fakePassword, fakeSchoolLogin, fakeStudentId, withFakeTigerDuckLogin } from "./fixtures/school-login";

const loginDialog = (page: Page) => page.getByRole("dialog", { name: "Sign in to school system" });

async function signIn(page: Page) {
  const login = loginDialog(page);
  await login.getByLabel("Student ID", { exact: true }).fill(fakeStudentId);
  await login.getByLabel("Password", { exact: true }).fill(fakePassword);
  await login.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(login).toHaveCount(0);
}

test("Windows encrypts the school password, uses it after restart, and deletes it on sign-out", async ({
  backendHandler, backendOrigin, schoolHandler, schoolOrigin,
}, testInfo) => {
  test.skip(process.platform !== "win32", "Verifies encryption using Windows DPAPI.");
  schoolHandler.respond = fakeSchoolLogin();
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  const options = {
    systemLanguages: ["en-US"],
    testEndpoints: { school: schoolOrigin, backend: backendOrigin },
  };

  await withDesktop(async (desktop) => {
    await signIn(await desktop.firstWindow());
    const saved = await readFile(testInfo.outputPath("user-data", "school-credentials.json"), "utf8");
    expect(saved).not.toContain(fakePassword);
    expect(saved).not.toContain(fakeStudentId);
  }, testInfo, options);

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await expect(page.getByRole("status")).toHaveText(`Signed in as ${fakeStudentId}`);
    await expect(loginDialog(page)).toHaveCount(0);

    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(loginDialog(page)).toBeVisible();
    await expect(stat(testInfo.outputPath("user-data", "school-credentials.json")))
      .rejects.toMatchObject({ code: "ENOENT" });
  }, testInfo, options);

  await withDesktop(async (desktop) => {
    await expect(loginDialog(await desktop.firstWindow())).toBeVisible();
  }, testInfo, options);
});

test("a test launch can enable and disable the credential store", async ({
  backendHandler, backendOrigin, schoolHandler, schoolOrigin,
}, testInfo) => {
  schoolHandler.respond = fakeSchoolLogin();
  backendHandler.respond = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
  const options = {
    systemLanguages: ["en-US"],
    testEndpoints: { school: schoolOrigin, backend: backendOrigin },
  };
  const saved = testInfo.outputPath("user-data", "school-credentials.json");

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await signIn(page);
    await expect(stat(saved)).rejects.toMatchObject({ code: "ENOENT" });
    await expect(page.getByText(
      "This computer can’t securely save your school password. You’ll need to enter it again when your school sign-in expires.",
    )).toBeVisible();
  }, testInfo, { ...options, testKeystore: "unavailable" });

  await withDesktop(async (desktop) => {
    await signIn(await desktop.firstWindow());
    await expect(stat(saved)).resolves.toBeDefined();
  }, testInfo, { ...options, testKeystore: "available" });

  // The simulated keystore has its own ciphertext, separate from OS-encrypted credentials.
  await withDesktop(async (desktop) => {
    await expect(loginDialog(await desktop.firstWindow())).toBeVisible();
  }, testInfo, options);

  await withDesktop(async (desktop) => {
    await expect(loginDialog(await desktop.firstWindow())).toBeVisible();
  }, testInfo, { ...options, testKeystore: "unavailable" });

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await expect(page.getByRole("status")).toHaveText(`Signed in as ${fakeStudentId}`);
  }, testInfo, { ...options, testKeystore: "available" });
});
