import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/network";
import { fakePassword, fakeSchoolLogin, fakeStudentId } from "./fixtures/school-login";

const loginResponse = {
  access_token: "fixture-access-token",
  refresh_token: "fixture-refresh-token",
  token_type: "Bearer",
  expires_in: 3600,
  user: { id: "fixture-user", student_id: fakeStudentId, display_name: null },
  device_id: "fixture-server-device",
};

async function signIn(page: Page) {
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Sign in to school system" });
  await dialog.getByLabel("Student ID", { exact: true }).fill(fakeStudentId);
  await dialog.getByLabel("Password", { exact: true }).fill(fakePassword);
  await dialog.getByRole("button", { name: "Sign in", exact: true }).click();
}

test.use({ systemLanguages: ["en-US"] });

test("school sign-in exchanges Moodle tokens for a TigerDuck session", async ({ page, schoolHandler, backendHandler }) => {
  schoolHandler.respond = fakeSchoolLogin({
    mobileToken: Buffer.from("fixture-signature:::fixture-webservice-token:::fixture-private-token").toString("base64url"),
  });
  const requests: unknown[] = [];
  backendHandler.respond = async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    if (request.method !== "POST" || request.url !== "/v4/auth/login") {
      response.writeHead(404).end();
      return;
    }
    requests.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(loginResponse));
  };

  await signIn(page);
  await expect(page.getByRole("status")).toHaveText(`Signed in as ${fakeStudentId}`);
  expect(requests).toEqual([{
    student_id: fakeStudentId,
    moodle_token: "fixture-webservice-token",
    moodle_private_token: "fixture-private-token",
    device_info: {
      client_device_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      platform: process.platform === "win32" ? "windows" : "linux",
      app_version: "1.0.0",
    },
  }]);
});

for (const [status, error, message] of [
  [503, "moodle_unreachable", "Moodle is under maintenance. Try again later."],
  [401, "moodle_verification_failed", "Moodle token is no longer valid; reauthorization required."],
] as const) {
  test(`school access remains available after ${error}`, async ({ page, schoolHandler, backendHandler }) => {
    schoolHandler.respond = fakeSchoolLogin();
    backendHandler.respond = (_request, response) => {
      response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ error }));
    };

    await signIn(page);
    await expect(page.getByRole("status")).toHaveText(`Signed in as ${fakeStudentId}`);
    await expect(page.getByRole("alert")).toHaveText(message);
  });
}
