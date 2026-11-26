import { withDesktop } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";

test("skipping school sign-in opens public bulletins and prompts again on relaunch", async ({
  backendHandler, backendOrigin, schoolOrigin,
}, testInfo) => {
  backendHandler.respond = (_request, response) => {
    response.writeHead(200, { "Content-Type": "application/json" })
      .end(JSON.stringify({ items: [], next_cursor: null }));
  };
  const options = {
    systemLanguages: ["en-US"],
    testEndpoints: { backend: backendOrigin, school: schoolOrigin },
  };

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    const login = page.getByRole("dialog", { name: "Sign in to school system" });
    await expect(login).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(login).toBeVisible();
    await expect(page.getByRole("navigation")).toHaveCount(0);
    await login.getByRole("button", { name: "Skip for now", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Announcements", exact: true })).toBeVisible();
    await expect(page.getByRole("region", { name: "Announcements", exact: true })).toBeVisible();
  }, testInfo, options);

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    const login = page.getByRole("dialog", { name: "Sign in to school system" });
    await expect(login).toBeVisible();
    await expect(login.getByRole("button", { name: "Skip for now", exact: true })).toBeVisible();
  }, testInfo, options);
});
