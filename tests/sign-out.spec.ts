import { withDesktop } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";
import { fakePassword, fakeSchoolLogin, fakeStudentId } from "./fixtures/school-login";

test("signing out in Settings returns to an empty sign-in form and survives a restart", async ({
  backendOrigin, schoolHandler, schoolOrigin,
}, testInfo) => {
  schoolHandler.respond = fakeSchoolLogin();
  const options = {
    systemLanguages: ["en-US"],
    testEndpoints: { backend: backendOrigin, school: schoolOrigin },
  };

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    const login = page.getByRole("dialog", { name: "Sign in to school system" });
    await login.getByLabel("Student ID", { exact: true }).fill(fakeStudentId);
    await login.getByLabel("Password", { exact: true }).fill(fakePassword);
    await login.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByRole("status")).toHaveText(`Signed in as ${fakeStudentId}`);

    const signOut = page.getByRole("button", { name: "Sign out", exact: true });
    await expect(signOut).toBeVisible();
    await signOut.click();
    await expect(login).toBeVisible();
    await expect(login.getByLabel("Student ID", { exact: true })).toHaveValue("");
    await expect(login.getByLabel("Password", { exact: true })).toHaveValue("");
    await expect(page.getByText(fakeStudentId, { exact: false })).toHaveCount(0);
    // A renderer reload reads the main-process session again, even before exiting the app.
    await page.reload();
    await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
    await expect(page.getByText(fakeStudentId, { exact: false })).toHaveCount(0);
  }, testInfo, options);

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
    await expect(page.getByText(fakeStudentId, { exact: false })).toHaveCount(0);
  }, testInfo, options);
});
