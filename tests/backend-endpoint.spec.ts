import type { ElectronApplication, Page } from "@playwright/test";
import { once } from "node:events";
import { createServer, type RequestListener } from "node:http";
import { skipStartupLogin } from "./fixtures/electron";
import { expect, test } from "./fixtures/network";

test.use({ systemLanguages: ["zh-TW"] });

async function openOtherSettings(desktop: ElectronApplication, page: Page) {
  const opened = desktop.waitForEvent("window");
  await page.keyboard.press("Control+Comma");
  const settings = await opened;
  await settings.waitForLoadState();
  await settings.getByRole("tab", { name: "其他設定" }).click();
  return settings;
}

/** Answers the probe the Mac app runs before it accepts an endpoint (EndpointHealthCheck). */
const tigerDuckMeta: RequestListener = (request, response) => {
  const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
  const body = {
    "/health": { status: "ok", env: "test" },
    "/version": { version: "test", api_base_path: "/v3", api_v4_base_path: "/v4" },
  }[path];
  if (!body) return response.writeHead(404).end();
  response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
};

/** A second fake backend on loopback HTTP that records the paths it is asked for. */
async function otherBackend(respond: RequestListener = tigerDuckMeta) {
  const paths: string[] = [];
  const server = createServer((request, response) => {
    paths.push(new URL(request.url ?? "/", "http://127.0.0.1").pathname);
    respond(request, response);
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test server address");
  return {
    origin: `http://127.0.0.1:${address.port}`,
    paths,
    [Symbol.asyncDispose]: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function saveEndpoint(settings: Page, value: string) {
  const change = settings.getByRole("region", { name: "更改端點" });
  await change.getByRole("textbox", { name: "API 端點" }).fill(value);
  await change.getByRole("button", { name: "儲存" }).click();
  return change;
}

test("「其他設定」顯示目前使用的後端位址", async ({ desktop, page, backendOrigin }) => {
  await skipStartupLogin(page);
  const settings = await openOtherSettings(desktop, page);

  await expect(settings.getByRole("region", { name: "目前端點" })).toContainText(`${backendOrigin}/v4`);
});

test("改成另一個 TigerDuck 後端後，之後的請求都送到新位址", async ({ desktop, page, backendHandler }) => {
  await using other = await otherBackend();
  const oldPaths: string[] = [];
  backendHandler.respond = (request, response) => {
    oldPaths.push(new URL(request.url ?? "/", "http://127.0.0.1").pathname);
    response.writeHead(404).end();
  };
  await skipStartupLogin(page);
  const settings = await openOtherSettings(desktop, page);

  const change = await saveEndpoint(settings, `${other.origin}/v4`);
  await expect(change.getByRole("status")).toHaveText("已儲存。");
  await expect(settings.getByRole("region", { name: "目前端點" })).toContainText(`${other.origin}/v4`);
  expect(other.paths).toEqual(["/health", "/version"]);

  const oldRequests = oldPaths.length;
  await page.getByRole("button", { name: "重新整理", exact: true }).click();
  await expect.poll(() => other.paths).toContain("/v4/bulletins");
  expect(oldPaths.slice(oldRequests)).not.toContain("/v4/bulletins");
});
