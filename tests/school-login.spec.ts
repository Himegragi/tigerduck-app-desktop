import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/network";
import { fakePassword, fakeSchoolLogin, fakeStudentId } from "./fixtures/school-login";

test.use({ systemLanguages: ["zh-TW"] });

test.describe("English school sign-in", () => {
  test.use({ systemLanguages: ["en-US"] });

  test("Settings opens a localized sign-in dialog and displays the signed-in student", async ({ page, schoolHandler }) => {
    schoolHandler.respond = (_request, response) => response.writeHead(503).end();
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("button", { name: "Sign in", exact: true }).click();

    const login = page.getByRole("dialog", { name: "Sign in to school system" });
    const password = login.getByLabel("Password", { exact: true });
    const submit = login.getByRole("button", { name: "Sign in", exact: true });
    await login.getByLabel("Student ID", { exact: true }).fill(fakeStudentId);
    await password.fill(fakePassword);
    await submit.click();
    await expect(login.getByRole("alert")).toHaveText(
      "The school system is undergoing maintenance or returned an unexpected response. Please try again later.",
    );

    schoolHandler.respond = fakeSchoolLogin();
    await password.fill(fakePassword);
    await submit.click();
    await expect(page.getByRole("status")).toHaveText(`Signed in as ${fakeStudentId}`);
  });
});

async function openLogin(page: Page) {
  await page.getByRole("button", { name: "登入", exact: true }).click();
  return page.getByRole("dialog", { name: "登入校務系統" });
}

async function submitLogin(login: Awaited<ReturnType<typeof openLogin>>, password = fakePassword) {
  await login.getByLabel("學號", { exact: true }).fill(fakeStudentId);
  await login.getByLabel("密碼", { exact: true }).fill(password);
  await login.getByRole("button", { name: "登入", exact: true }).click();
}

test("學生可從需要登入開啟表單，切換密碼顯示並登入學校", async ({ page, schoolHandler, backendHandler }) => {
  schoolHandler.respond = fakeSchoolLogin();
  let backendRequests = 0;
  backendHandler.respond = (_request, response) => {
    backendRequests += 1;
    response.writeHead(400).end();
  };

  const login = await openLogin(page);
  const password = login.getByLabel("密碼", { exact: true });
  await login.getByLabel("學號", { exact: true }).fill(`  ${fakeStudentId.toLowerCase()}  `);
  await password.fill(fakePassword);
  await expect(password).toHaveAttribute("type", "password");
  await login.getByRole("button", { name: "顯示密碼" }).click();
  await expect(password).toHaveAttribute("type", "text");
  await login.getByRole("button", { name: "隱藏密碼" }).click();
  await expect(password).toHaveAttribute("type", "password");
  await login.getByRole("button", { name: "登入", exact: true }).click();

  await expect(login).toHaveCount(0);
  await expect(page.getByText(`已登入 ${fakeStudentId}`, { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "尚未登入" })).toHaveCount(0);
  await expect(page.getByText(fakePassword, { exact: true })).toHaveCount(0);
  expect(backendRequests).toBe(0);
});

test("學校拒絕密碼時顯示帳密錯誤，學生可重新登入", async ({ page, schoolHandler }) => {
  schoolHandler.respond = fakeSchoolLogin();
  const login = await openLogin(page);
  await submitLogin(login, "wrong-fixture-password");
  await expect(login.getByRole("alert")).toHaveText("登入失敗，請確認您的帳號與密碼。");
  await expect(login.getByLabel("密碼", { exact: true })).toHaveValue("");

  await submitLogin(login);
  await expect(page.getByText(`已登入 ${fakeStudentId}`, { exact: true })).toBeVisible();
});

test("Moodle 的 SSO 登入頁回報拒絕時顯示帳密錯誤", async ({ page, schoolHandler }) => {
  schoolHandler.respond = fakeSchoolLogin({ rejectMoodleLogin: true });
  const login = await openLogin(page);
  await submitLogin(login);
  await expect(login.getByRole("alert")).toHaveText("登入失敗，請確認您的帳號與密碼。");
});

test("學校維護時顯示學校系統錯誤", async ({ page, schoolHandler }) => {
  schoolHandler.respond = (_request, response) => {
    response.writeHead(503, { "content-type": "text/html" }).end("<h1>Maintenance</h1>");
  };
  const login = await openLogin(page);
  await submitLogin(login);
  await expect(login.getByRole("alert")).toHaveText("學校系統維護中或回應異常，請稍後再試。");
});

test("Moodle token 格式異常時不會登入", async ({ page, schoolHandler }) => {
  const encoded = Buffer.from("fixture-signature:::fixture-webservice-token:::").toString("base64url");
  schoolHandler.respond = fakeSchoolLogin({ mobileToken: `${encoded}==` });
  const login = await openLogin(page);
  await submitLogin(login);
  await expect(login.getByRole("alert")).toHaveText("學校系統維護中或回應異常，請稍後再試。");
});

test("連不上學校時顯示網路錯誤", async ({ page, schoolHandler }) => {
  schoolHandler.respond = (request) => request.socket.destroy();
  const login = await openLogin(page);
  await submitLogin(login);
  await expect(login.getByRole("alert")).toHaveText("無法連線，請檢查網路連線");
});

test("SSO 表單無法將密碼送往 TigerDuck 後端", async ({
  page, schoolHandler, backendHandler, backendOrigin,
}) => {
  let requests = 0;
  backendHandler.respond = (_request, response) => {
    requests += 1;
    response.end();
  };
  schoolHandler.respond = fakeSchoolLogin({ credentialAction: `${backendOrigin}/receive` });
  const login = await openLogin(page);
  await submitLogin(login);
  await expect(login.getByRole("alert")).toHaveText("學校系統維護中或回應異常，請稍後再試。");
  expect(requests).toBe(0);
});

test("SSO 的 307 轉址不會重送密碼", async ({ page, schoolHandler }) => {
  const respond = fakeSchoolLogin({ credentialRedirect: { status: 307, location: "/replayed" } });
  let replays = 0;
  schoolHandler.respond = (request, response) => {
    if (request.url === "/replayed") {
      replays += 1;
      response.end();
    } else {
      respond(request, response);
    }
  };
  const login = await openLogin(page);
  await submitLogin(login);
  await expect(login.getByRole("alert")).toHaveText("學校系統維護中或回應異常，請稍後再試。");
  expect(replays).toBe(0);
});
