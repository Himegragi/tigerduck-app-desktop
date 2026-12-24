import type { Locator, Page } from "@playwright/test";
import type { IncomingMessage } from "node:http";
import { Readable } from "node:stream";
import { expect, test } from "./fixtures/network";
import { fakePassword, fakeSchoolLogin, fakeStudentId, withFakeTigerDuckLogin } from "./fixtures/school-login";
import { signOutInSettings } from "./fixtures/settings";
import { loginScreen, signInToSchool, skipStartupLogin } from "./fixtures/sign-in";

test.use({ systemLanguages: ["en-US"] });

async function expectFullWindow(page: Page, login: Locator) {
  const size = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  await expect.poll(async () => {
    const box = await login.boundingBox();
    return box && Object.fromEntries(Object.entries(box).map(([key, value]) => [key, Math.round(value)]));
  }).toEqual({ x: 0, y: 0, ...size });
}

test("the sign-in screen fills the window at first launch and again after sign-out", async ({ desktop, page, schoolHandler }) => {
  schoolHandler.respond = fakeSchoolLogin();
  const login = await loginScreen(page);
  await expect(login).toBeVisible();
  await expectFullWindow(page, login);
  await expect(login.getByRole("heading", { name: "TigerDuck", exact: true })).toBeVisible();
  await expect(login.getByText("Sign in with your NTUST SSO account", { exact: true })).toBeVisible();
  await expect(login.getByText(
    "This app is not affiliated with National Taiwan University of Science and Technology.",
    { exact: true },
  )).toBeVisible();
  await expect(page.getByRole("navigation")).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await expect(await signInToSchool(page)).toHaveCount(0);
  await signOutInSettings(desktop, page);

  await expect(login).toBeVisible();
  await expectFullWindow(page, login);
  await expect(page.getByRole("navigation")).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("Enter in the student ID moves to the password, and Enter there signs in", async ({ page, schoolHandler }) => {
  const school = fakeSchoolLogin();
  let schoolRequests = 0;
  schoolHandler.respond = (request, response) => {
    schoolRequests += 1;
    school(request, response);
  };
  const login = await loginScreen(page);
  const studentId = login.getByLabel("Student ID", { exact: true });
  const password = login.getByLabel("Password", { exact: true });
  await expect(studentId).toBeFocused();

  await password.fill(fakePassword);
  await studentId.fill(fakeStudentId);
  await studentId.press("Enter");
  await expect(password).toBeFocused();
  await expect(password).toHaveValue(fakePassword);
  expect(schoolRequests).toBe(0);

  await password.press("Enter");
  await expect(login).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: /^Signed in to NTUST SSO$/ })).toBeVisible();
});

test("the eye button reveals and hides the password", async ({ page }) => {
  const login = await loginScreen(page);
  const password = login.getByLabel("Password", { exact: true });
  await password.fill(fakePassword);
  await expect(password).toHaveAttribute("type", "password");

  const show = login.getByRole("button", { name: "Show password", exact: true });
  await expect(show).toHaveText("");
  await show.click();
  await expect(password).toHaveAttribute("type", "text");
  await login.getByRole("button", { name: "Hide password", exact: true }).click();
  await expect(password).toHaveAttribute("type", "password");
});

test("signing in from a sign-in-required page shows the full sign-in screen and Back returns to the page", async ({
  page,
}) => {
  await skipStartupLogin(page);
  await page.getByRole("button", { name: "Calendar", exact: true }).click();
  await page.getByRole("button", { name: "Sign in", exact: true }).click();

  const login = await loginScreen(page);
  await expect(login).toBeVisible();
  await expectFullWindow(page, login);
  await expect(page.getByRole("navigation")).toHaveCount(0);
  await expect(login.getByRole("button", { name: "Skip for now", exact: true })).toHaveCount(0);

  await login.getByRole("button", { name: "Back", exact: true }).click();
  await expect(login).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Calendar", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Not signed in", exact: true })).toBeVisible();
});

// MacLoginView disables only its buttons while signing in: the fields and the TigerSync switch stay
// usable (MacLoginView.swift:43-77, :103-118). The sign-in sends what was typed when it was asked for
// (:181-186), and the switch writes the setting that the first sync reads (AppEnvironment.swift:46-49).
for (const during of ["the school sign-in", "the TigerDuck sign-in"]) {
  test(`edits and a TigerSync change during ${during} leave the request as sent and take the new switch`, async ({
    page, schoolHandler, backendHandler,
  }) => {
    const school = fakeSchoolLogin();
    const passwords: string[] = [];
    let release: (() => void) | undefined;
    const hold = (answer: () => void) => { release = answer; };
    schoolHandler.respond = (request, response) => {
      if (request.method !== "POST" || !request.url?.startsWith("/account/login")) return school(request, response);
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        const body = Buffer.concat(chunks);
        passwords.push(new URLSearchParams(body.toString()).get("Password") ?? "");
        const replay = () => school(Object.assign(Readable.from([body]), {
          method: request.method, url: request.url, headers: request.headers,
        }) as unknown as IncomingMessage, response);
        if (during === "the school sign-in" && !release) hold(replay);
        else replay();
      });
    };
    const backend = withFakeTigerDuckLogin((_request, response) => response.writeHead(404).end());
    backendHandler.respond = (request, response) => {
      if (during === "the TigerDuck sign-in" && request.url === "/v4/auth/login") hold(() => backend(request, response));
      else backend(request, response);
    };

    const login = await signInToSchool(page);
    await expect.poll(() => !!release).toBe(true);
    const studentId = login.getByLabel("Student ID", { exact: true });
    const password = login.getByLabel("Password", { exact: true });
    await studentId.fill("EDITED-STUDENT", { timeout: 5000 });
    await password.fill("edited-password", { timeout: 5000 });
    await login.getByRole("button", { name: "Show password", exact: true }).click({ timeout: 5000 });
    await login.getByRole("switch", { name: "Enable TigerSync", exact: true }).uncheck({ timeout: 5000 });
    await expect(login.getByRole("button", { name: "Signing in…" })).toBeDisabled();
    release!();

    await expect(login).toHaveCount(0);
    // The school and Moodle sign-ins each post it once.
    expect(passwords).toEqual([fakePassword, fakePassword]);
    expect(await page.evaluate(() => window.tigerDuck.getSchoolStudentId())).toBe(fakeStudentId);
    expect(await page.evaluate(() => window.tigerDuck.getTigerSyncPreferences())).toMatchObject({ cloud_sync_enabled: false });
  });
}
