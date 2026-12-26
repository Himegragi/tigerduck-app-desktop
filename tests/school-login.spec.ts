import { text } from "node:stream/consumers";
import { expect, test } from "./fixtures/network";
import { fakePassword, fakeSchoolLogin, fakeStudentId } from "./fixtures/school-login";
import { openSettings } from "./fixtures/settings";
import { loginScreen, signInToSchool, skipStartupLogin } from "./fixtures/sign-in";

test.use({ systemLanguages: ["zh-TW"] });

test.describe("English school sign-in", () => {
  test.use({ systemLanguages: ["en-US"] });

  test("Settings opens a localized sign-in screen and confirms school sign-in", async ({
    desktop, page, schoolHandler,
  }) => {
    schoolHandler.respond = (_request, response) => response.writeHead(503).end();
    await skipStartupLogin(page, "Skip for now");
    const settings = await openSettings(desktop, page, "account");
    await settings.getByRole("button", { name: "Sign in", exact: true }).click();

    const login = await loginScreen(settings);
    const password = login.getByLabel("Password", { exact: true });
    const submit = login.getByRole("button", { name: "Sign in", exact: true });
    await login.getByLabel("Student ID", { exact: true }).fill(fakeStudentId);
    await password.fill(fakePassword);
    await submit.click();
    await expect(login.getByRole("alert")).toHaveText(
      "Invalid server response",
    );

    schoolHandler.respond = fakeSchoolLogin();
    await password.fill(fakePassword);
    await submit.click();
    await expect(page.getByRole("status").filter({ hasText: /^Signed in to NTUST SSO$/ })).toBeVisible();
  });

  for (const stage of ["school", "school failure", "backend"] as const) {
    test(`sign-out superseding ${stage} sign-in leaves the dialog quiet`, async ({
      page, schoolHandler, backendHandler,
    }) => {
      const started = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const schoolLogin = fakeSchoolLogin();
      schoolHandler.respond = (request, response) => {
        if (stage === "backend") return schoolLogin(request, response);
        started.resolve();
        void release.promise.then(() => {
          if (stage === "school failure") response.writeHead(503).end();
          else schoolLogin(request, response);
        });
      };
      backendHandler.respond = (request, response) => {
        if (request.method !== "POST" || request.url !== "/v4/auth/login") return response.writeHead(404).end();
        request.resume();
        started.resolve();
        void release.promise.then(() => response.writeHead(503).end());
      };
      const login = await loginScreen(page);
      const submit = login.getByRole("button", { name: "Sign in", exact: true });
      let signedOut: Promise<void> | undefined;
      try {
        await login.getByLabel("Student ID", { exact: true }).fill(fakeStudentId);
        await login.getByLabel("Password", { exact: true }).fill(fakePassword);
        await submit.click();
        await started.promise;
        signedOut = page.evaluate(() => window.tigerDuck.signOut());
        if (stage !== "backend") await signedOut;
        else await expect.poll(() => page.evaluate(() => window.tigerDuck.getSchoolStudentId())).toBeNull();
      } finally {
        release.resolve();
        await signedOut;
      }
      await expect(submit).toBeEnabled();
      await expect(login.getByRole("alert")).toHaveCount(0);
      await expect(page.evaluate(() => window.tigerDuck.getSchoolStudentId())).resolves.toBeNull();
    });
  }
});

test("學生可在啟動時切換密碼顯示並登入學校", async ({ page, schoolHandler }) => {
  schoolHandler.respond = fakeSchoolLogin();

  const login = await loginScreen(page);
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
  await expect(page.getByText("已登入台科大 SSO", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "尚未登入" })).toHaveCount(0);
  await expect(page.getByText(fakePassword, { exact: true })).toHaveCount(0);
});

test("學校拒絕密碼時顯示帳密錯誤，學生可重新登入", async ({ page, schoolHandler }) => {
  schoolHandler.respond = fakeSchoolLogin();
  const login = await signInToSchool(page, { password: "wrong-fixture-password" });
  await expect(login.getByRole("alert")).toHaveText("登入失敗，請確認您的帳號與密碼。");
  await expect(login.getByLabel("密碼", { exact: true })).toHaveValue("wrong-fixture-password");

  await signInToSchool(page);
  await expect(page.getByText("已登入台科大 SSO", { exact: true })).toBeVisible();
});

// Like Mac, which never clears the field: the student corrects what they typed and tries again.
test("登入失敗後保留遮住的密碼，改正後即可登入", async ({ page, schoolHandler }) => {
  schoolHandler.respond = fakeSchoolLogin();
  const login = await signInToSchool(page, { password: `${fakePassword}x` });
  const password = login.getByLabel("密碼", { exact: true });
  const submit = login.getByRole("button", { name: "登入", exact: true });
  await expect(login.getByRole("alert")).toHaveText("登入失敗，請確認您的帳號與密碼。");
  await expect(password).toHaveValue(`${fakePassword}x`);
  await expect(password).toHaveAttribute("type", "password");
  await expect(password).toBeEditable();

  await password.press("End");
  await password.press("Backspace");
  await submit.click();
  await expect(login).toHaveCount(0);
  await expect(page.getByText("已登入台科大 SSO", { exact: true })).toBeVisible();
});

// A failure that says nothing about the password keeps it too, to send again as it is.
for (const failure of ["學校系統無法使用", "登入呼叫失敗"] as const) {
  test(`${failure}時保留密碼，可直接再試一次`, async ({ desktop, page, schoolHandler }) => {
    const school = fakeSchoolLogin();
    let down = failure === "學校系統無法使用";
    schoolHandler.respond = (request, response) => down
      ? void response.writeHead(503, { "content-type": "text/html" }).end("<h1>Maintenance</h1>")
      : school(request, response);
    if (failure === "登入呼叫失敗") {
      await desktop.evaluate(({ ipcMain }) => {
        const handlers = Reflect.get(ipcMain, "_invokeHandlers") as Map<string, (...args: unknown[]) => unknown>;
        const signIn = handlers.get("school:sign-in")!;
        let failed = false;
        handlers.set("school:sign-in", (...args) => {
          if (failed) return signIn(...args);
          failed = true;
          throw new Error("fixture failure");
        });
      });
    }

    const login = await signInToSchool(page);
    const password = login.getByLabel("密碼", { exact: true });
    await expect(login.getByRole("alert")).toHaveText("伺服器回應無效");
    await expect(password).toHaveValue(fakePassword);
    await expect(password).toBeEditable();

    down = false;
    await login.getByRole("button", { name: "登入", exact: true }).click();
    await expect(login).toHaveCount(0);
  });
}

test("Moodle 的 SSO 登入頁回報拒絕時顯示帳密錯誤", async ({ page, schoolHandler }) => {
  schoolHandler.respond = fakeSchoolLogin({ rejectMoodleLogin: true });
  const login = await signInToSchool(page);
  await expect(login.getByRole("alert")).toHaveText("登入失敗，請確認您的帳號與密碼。");
});

test("學校維護時顯示學校系統錯誤", async ({ page, schoolHandler }) => {
  schoolHandler.respond = (_request, response) => {
    response.writeHead(503, { "content-type": "text/html" }).end("<h1>Maintenance</h1>");
  };
  const login = await signInToSchool(page);
  await expect(login.getByRole("alert")).toHaveText("伺服器回應無效");
});

test("登入進行中，重複登入不會顯示伺服器錯誤", async ({ page, schoolHandler }) => {
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const signIn = fakeSchoolLogin();
  schoolHandler.respond = (request, response) => {
    started.resolve();
    void release.promise.then(() => signIn(request, response));
  };
  await page.evaluate(({ id, password }) => {
    void window.tigerDuck.signInToSchool(id, password, true);
  }, { id: fakeStudentId, password: fakePassword });

  try {
    await started.promise;
    const login = await signInToSchool(page);
    await expect(login.getByRole("button", { name: "登入", exact: true })).toBeEnabled();
    await expect(login.getByRole("alert")).toHaveCount(0);
  } finally {
    release.resolve();
  }
  await expect.poll(() => page.evaluate(() => window.tigerDuck.getSchoolStudentId())).toBe(fakeStudentId);
});

test("Moodle token 格式異常時不會登入", async ({ page, schoolHandler }) => {
  const encoded = Buffer.from("fixture-signature:::fixture-webservice-token:::").toString("base64url");
  schoolHandler.respond = fakeSchoolLogin({ mobileToken: `${encoded}==` });
  const login = await signInToSchool(page);
  await expect(login.getByRole("alert")).toHaveText("伺服器回應無效");
});

test("連不上學校時顯示網路錯誤", async ({ page, schoolHandler }) => {
  schoolHandler.respond = (request) => request.socket.destroy();
  const login = await signInToSchool(page);
  await expect(login.getByRole("alert")).toHaveText("無法連線，請檢查網路連線");
});

test("SSO 表單無法將密碼送往 TigerDuck 後端", async ({
  page, schoolHandler, backendHandler, backendOrigin,
}) => {
  // The app also asks the TigerDuck server for things of its own, as when its window gets the focus.
  const received: string[] = [];
  backendHandler.respond = async (request, response) => {
    const index = received.push(`${request.url} ${JSON.stringify(request.headers)}`) - 1;
    received[index] += ` ${await text(request).catch(() => "")}`;
    response.end();
  };
  // In a test build, a request of the school client that got past its host checks would arrive here.
  const school = fakeSchoolLogin({ credentialAction: `${backendOrigin}/receive` });
  schoolHandler.respond = (request, response) => {
    if (request.url?.startsWith("/receive")) received.push(request.url);
    school(request, response);
  };
  const alert = (await signInToSchool(page)).getByRole("alert");
  await expect(alert).toBeVisible();
  const encoded = new URLSearchParams({ password: fakePassword }).toString().replace("password=", "");
  expect(received.filter((request) => request.startsWith("/receive") ||
    [fakePassword, encoded, encodeURIComponent(fakePassword)].some((password) => request.includes(password)))).toEqual([]);
  await expect(alert).toHaveText("伺服器回應無效");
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
  const login = await signInToSchool(page);
  await expect(login.getByRole("alert")).toHaveText("伺服器回應無效");
  expect(replays).toBe(0);
});
