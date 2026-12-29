import type { ElectronApplication, Page } from "@playwright/test";
import { changeEndpoint, otherBackend, saveEndpoint, tigerDuckMeta } from "./fixtures/backend-endpoint";
import { skipStartupLogin, withDesktop } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";
import { serveProductionSchool, showBulletins, signInAndShowBulletins } from "./fixtures/bulletins";
import { fakeSchoolLogin, withFakeTigerDuckLogin } from "./fixtures/school-login";
import { signInFromSettings } from "./fixtures/settings";

test.use({ systemLanguages: ["zh-TW"] });

async function openOtherSettings(desktop: ElectronApplication, page: Page) {
  const opened = desktop.waitForEvent("window");
  await page.keyboard.press("Control+Comma");
  const settings = await opened;
  await settings.waitForLoadState();
  await settings.getByRole("tab", { name: "其他設定" }).click();
  return settings;
}

test("「其他設定」顯示目前使用的後端位址", async ({ desktop, page, backendOrigin }) => {
  await skipStartupLogin(page);
  const settings = await openOtherSettings(desktop, page);

  await expect(settings.getByRole("region", { name: "目前端點" })).toContainText(`${backendOrigin}/v4`);
});

test("改成另一個 TigerDuck 後端後，之後的請求都送到新位址", async ({ desktop, page, backendHandler, schoolHandler }) => {
  schoolHandler.respond = fakeSchoolLogin();
  await using other = await otherBackend(withFakeTigerDuckLogin(tigerDuckMeta));
  const oldPaths: string[] = [];
  backendHandler.respond = (request, response) => {
    oldPaths.push(new URL(request.url ?? "/", "http://127.0.0.1").pathname);
    response.writeHead(404).end();
  };
  await skipStartupLogin(page);
  const settings = await openOtherSettings(desktop, page);

  const change = await changeEndpoint(settings, `${other.origin}/v4`);
  await expect(change.getByRole("status")).toHaveText("已儲存。");
  await expect(settings.getByRole("region", { name: "目前端點" })).toContainText(`${other.origin}/v4`);
  expect(other.paths.slice(0, 2)).toEqual(["/health", "/version"]);
  await expect.poll(() => other.paths).toContain("/v4/app-home");

  const oldRequests = oldPaths.length;
  await signInFromSettings(desktop, page);
  await expect.poll(() => page.evaluate(() => window.tigerDuck.getSchoolStudentId())).not.toBeNull();
  await showBulletins(page);
  await expect.poll(() => other.paths).toContain("/v4/bulletins");
  expect(oldPaths.slice(oldRequests)).not.toContain("/v4/bulletins");
});

test("對方不是 TigerDuck 後端或連不上時拒絕儲存並說明原因", async ({ desktop, page, backendOrigin }) => {
  await using notFound = await otherBackend((_request, response) => response.writeHead(404).end());
  await using noVersion = await otherBackend((request, response) => {
    if (request.url === "/api/health") {
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ status: "OK" }));
      return;
    }
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ version: "1" }));
  });
  const closed = await otherBackend();
  await closed[Symbol.asyncDispose]();
  await skipStartupLogin(page);
  const settings = await openOtherSettings(desktop, page);
  const effective = settings.getByRole("region", { name: "目前端點" });

  for (const [backend, base, probed] of [
    [notFound, `${notFound.origin}/v4`, ["/health"]],
    [noVersion, `${noVersion.origin}/api/v4`, ["/api/health", "/api/version"]],
  ] as const) {
    const change = await saveEndpoint(settings, base);
    await expect.poll(() => backend.paths).toEqual(probed);
    await expect(change.getByRole("button", { name: "儲存" })).toBeEnabled();
    await expect(change.getByRole("alert")).toHaveText("該位址有回應，但不是 TigerDuck 後端。");
  }

  const change = await saveEndpoint(settings, `${closed.origin}/v4`);
  await expect(change.getByRole("alert")).toHaveText(/^無法連線到該端點：.*ECONNREFUSED/);

  await saveEndpoint(settings, "api.example.com/v4");
  await expect(change.getByRole("alert"))
    .toHaveText("這不是有效的網址，請包含通訊協定，例如 https://api.example.com/v4");
  await expect(change.getByRole("status")).toHaveText("");
  await expect(effective).toContainText(`${backendOrigin}/v4`);
});

test("公開網址必須用 HTTPS，區域網路與本機位址可以用 HTTP", async ({ desktop, page }) => {
  await using other = await otherBackend();
  await skipStartupLogin(page);
  const settings = await openOtherSettings(desktop, page);
  const change = settings.getByRole("region", { name: "更改端點" });
  await expect(change).toContainText("除了私有 IP 範圍，僅允許 HTTPS。");

  // Alternate the two answers, so each check is seen to replace the previous message.
  const insecure = "這個位址必須使用 https。";
  const allowed = "無法連線到該端點：External HTTP is disabled in ordinary tests";
  for (const [base, message] of [
    ["http://api.example.com/v4", insecure],
    ["http://192.168.0.10:1/v4", allowed],
    ["http://8.8.8.8/v4", insecure],
    ["http://[fd00::1]:1/v4", allowed],
    ["http://100.64.0.1/v4", insecure],
    ["http://[::ffff:10.0.0.1]:1/v4", allowed],
    ["http://printer.local/v4", insecure],
    ["http://dev.localhost:1/v4", allowed],
    ["http://[::ffff:8.8.8.8]/v4", insecure],
  ]) {
    await saveEndpoint(settings, base);
    await expect(change.getByRole("alert"), base).toHaveText(message);
  }
  expect(other.paths).toEqual([]);

  const port = new URL(other.origin).port;
  await changeEndpoint(settings, `https://127.0.0.1:${port}/v4`);
  await expect(change.getByRole("status")).toHaveText("已儲存。因為是私有位址，已將 https 改為 http。");
  await expect(settings.getByRole("region", { name: "目前端點" })).toContainText(`http://127.0.0.1:${port}/v4`);
  await expect(change.getByRole("textbox", { name: "API 端點" })).toHaveValue(`http://127.0.0.1:${port}/v4`);
});

test.describe("正式建置", () => {
  test.use({ desktopBuild: "production" });

  test("不理會測試用的環境變數，但可以在設定中改後端位址，重新開啟後仍沿用", async ({
    backendOrigin, schoolOrigin, schoolHandler,
  }, testInfo) => {
    schoolHandler.respond = fakeSchoolLogin();
    await using other = await otherBackend(withFakeTigerDuckLogin(tigerDuckMeta));
    const launch = (run: (desktop: ElectronApplication) => Promise<void>) => withDesktop(run, testInfo, {
      systemLanguages: ["zh-TW"],
      build: "production",
      testEndpoints: { backend: backendOrigin, school: schoolOrigin },
    });

    await launch(async (desktop) => {
      const page = await desktop.firstWindow();
      await skipStartupLogin(page);
      const settings = await openOtherSettings(desktop, page);
      const effective = settings.getByRole("region", { name: "目前端點" });
      await expect(effective).toContainText("https://api.tigerduck.app/v4");

      const change = await changeEndpoint(settings, `${other.origin}/v4`);
      await expect(change.getByRole("status")).toHaveText("已儲存。");
      await expect(effective).toContainText(`${other.origin}/v4`);
    });

    other.paths.length = 0;
    await launch(async (desktop) => {
      const page = await desktop.firstWindow();
      await serveProductionSchool(desktop, schoolOrigin);
      await signInAndShowBulletins(page);
      await expect.poll(() => other.paths).toContain("/v4/bulletins");
      const settings = await openOtherSettings(desktop, page);
      await expect(settings.getByRole("region", { name: "目前端點" })).toContainText(`${other.origin}/v4`);
    });
  });
});
