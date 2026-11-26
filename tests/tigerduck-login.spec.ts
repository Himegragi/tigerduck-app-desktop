import type { Page } from "@playwright/test";
import { readFile, readdir } from "node:fs/promises";
import { withDesktop } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";
import { fakePassword, fakeSchoolLogin, fakeStudentId, fakeTigerDuckSession as loginResponse } from "./fixtures/school-login";

async function signIn(page: Page) {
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
    await expect(page.getByRole("alert").filter({ hasText: message })).toHaveText(message);
  });
}

test("TigerDuck automatically refreshes an expired access token and uses the rotated pair", async ({
  page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeSchoolLogin();
  const refreshes: unknown[] = [];
  backendHandler.respond = async (request, response) => {
    if (request.url === "/v4/auth/login" && request.method === "POST") {
      response.writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify({ ...loginResponse, expires_in: 1 }));
      return;
    }
    if (request.url === "/v4/auth/refresh" && request.method === "POST") {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      refreshes.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
        access_token: `fixture-access-${refreshes.length}`,
        refresh_token: `fixture-rotated-${refreshes.length}`,
        token_type: "Bearer",
        expires_in: refreshes.length === 1 ? 1 : 3600,
      }));
      return;
    }
    response.writeHead(404).end();
  };

  await signIn(page);
  await expect.poll(() => refreshes).toEqual([
    { refresh_token: "fixture-refresh-token" },
    { refresh_token: "fixture-rotated-1" },
  ]);
});

test("a lost refresh response is retried once and TigerSync recovers through a fresh exchange", async ({
  schoolHandler, backendHandler, backendOrigin, schoolOrigin, systemLanguages,
}, testInfo) => {
  test.skip(process.platform !== "win32", "Uses a real Windows DPAPI profile to verify persistent sessions.");
  schoolHandler.respond = fakeSchoolLogin();
  const refreshes: unknown[] = [];
  let recovered = false;
  const authorization: string[] = [];
  backendHandler.respond = async (request, response) => {
    if (request.url === "/v4/auth/login") {
      response.writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify(recovered ? {
          ...loginResponse, access_token: "fresh-access", refresh_token: "fresh-refresh",
        } : { ...loginResponse, expires_in: 0 }));
    } else if (request.url === "/v4/auth/refresh") {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      refreshes.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      recovered = refreshes.length >= 2;
      request.socket.destroy();
    } else if (request.url?.endsWith("/preferences")) {
      if (request.headers.authorization) authorization.push(request.headers.authorization);
      response.writeHead(200, { "content-type": "application/json" }).end("{}");
    } else {
      response.writeHead(404).end();
    }
  };
  const options = { systemLanguages, testEndpoints: { backend: backendOrigin, school: schoolOrigin } };

  await withDesktop(async (desktop) => {
    await signIn(await desktop.firstWindow());
    await expect.poll(() => refreshes.length).toBe(1);
    const storedSession = await readFile(testInfo.outputPath("user-data", "tigerduck-session.json"), "utf8");
    expect(storedSession).not.toContain(loginResponse.access_token);
    expect(storedSession).not.toContain(loginResponse.refresh_token);
  }, testInfo, options);
  await withDesktop(async () => {
    await expect.poll(() => refreshes.length).toBe(2);
  }, testInfo, options);
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await expect(page.getByRole("status")).toHaveText(`Signed in as ${fakeStudentId}`);
    await expect.poll(() => authorization).toContain("Bearer fresh-access");
    expect(refreshes).toEqual([
      { refresh_token: "fixture-refresh-token" },
      { refresh_token: "fixture-refresh-token" },
    ]);
  }, testInfo, options);
});

test("TigerDuck can refresh in memory when OS credential storage is unavailable", async ({
  schoolHandler, backendHandler, backendOrigin, schoolOrigin, systemLanguages,
}, testInfo) => {
  schoolHandler.respond = fakeSchoolLogin();
  let refreshes = 0;
  backendHandler.respond = (request, response) => {
    if (request.url === "/v4/auth/login") {
      response.writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify({ ...loginResponse, expires_in: 0 }));
    } else if (request.url === "/v4/auth/refresh") {
      refreshes += 1;
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
        access_token: "fixture-volatile-access-token",
        refresh_token: "fixture-volatile-refresh-token",
        token_type: "Bearer",
        expires_in: 3600,
      }));
    } else {
      response.writeHead(404).end();
    }
  };

  const options = {
    systemLanguages,
    testEndpoints: { backend: backendOrigin, school: schoolOrigin },
    testKeystore: "unavailable" as const,
  };
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await signIn(page);
    await expect(page.getByRole("status")).toHaveText(`Signed in as ${fakeStudentId}`);
    await expect.poll(() => refreshes).toBe(1);
  }, testInfo, options);
  const profileFiles = await readdir(testInfo.outputPath("user-data"));
  expect(profileFiles.filter((name) => name.startsWith("tigerduck-session.json"))).toEqual([]);
});

test("the release build excludes the keystore test setting", async () => {
  const bundle = await readFile("dist/main/index.cjs", "utf8");
  expect(bundle).not.toContain("TIGERDUCK_TEST_KEYSTORE");
});
