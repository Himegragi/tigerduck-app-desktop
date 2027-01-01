import { withDesktop } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";
import { loginScreen } from "./fixtures/sign-in";

test("skipping school sign-in locks bulletins without fetching and prompts again on relaunch", async ({
  backendHandler, backendOrigin, schoolOrigin,
}, testInfo) => {
  const requests: string[] = [];
  backendHandler.respond = (request, response) => {
    if (request.url?.startsWith("/v4/bulletins")) requests.push(request.url);
    response.writeHead(200, { "Content-Type": "application/json" })
      .end(JSON.stringify({ items: [], next_cursor: null }));
  };
  const options = {
    systemLanguages: ["en-US"],
    testEndpoints: { backend: backendOrigin, school: schoolOrigin },
  };

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    const login = await loginScreen(page);
    await expect(login).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(login).toBeVisible();
    await expect(page.getByRole("navigation")).toHaveCount(0);
    await login.getByRole("button", { name: "Skip for now", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Announcements", exact: true })).toBeVisible();
    await expect(page.getByRole("region", { name: "Announcements", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Not signed in" })).toBeVisible();
    await expect(page.getByText("Sign in to view bulletins", { exact: true })).toBeVisible();
    await page.keyboard.press("Control+r");
    await expect(page.getByRole("region", { name: "Select a bulletin" })).toBeVisible();
    expect(requests).toEqual([]);
  }, testInfo, options);

  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    const login = await loginScreen(page);
    await expect(login).toBeVisible();
    await expect(login.getByRole("button", { name: "Skip for now", exact: true })).toBeVisible();
  }, testInfo, options);
});
