import type { Page } from "@playwright/test";
import type { RequestListener } from "node:http";
import { expect, test } from "./fixtures/network";
import { fakeSchoolLogin, withFakeTigerDuckLogin } from "./fixtures/school-login";
import { openSettings } from "./fixtures/settings";
import { loginScreen, signInToSchool } from "./fixtures/sign-in";

test.use({ systemLanguages: ["en-US"] });

// Records what reaches TigerSync, in order: each device-preferences report as `preferences:<on|off>`
// and every other TigerSync request as `<method> <path>`.
function recordTigerSync(events: string[]): RequestListener {
  return withFakeTigerDuckLogin(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const reply = (status: number, value: unknown) =>
      response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
    if (url.pathname.endsWith("/preferences")) {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      const { cloud_sync_enabled: enabled } = JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown>;
      events.push(`preferences:${enabled ? "on" : "off"}`);
      return reply(200, {});
    }
    if (!url.pathname.startsWith("/v4/sync")) return reply(404, {});
    events.push(`${request.method} ${url.pathname}`);
    if (url.pathname === "/v4/sync/revision") return reply(200, { revision: 1 });
    if (url.pathname === "/v4/sync/full") return reply(200, {
      current_revision: 1, courses: [], course_overrides: [], assignments: [], assignment_overrides: [],
    });
    return reply(404, {});
  });
}

const isSyncRequest = (event: string) => event.startsWith("GET /v4/sync");

// Refreshing a page is one of the things that asks TigerSync to sync.
async function refreshClassTable(page: Page) {
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  const refresh = page.getByRole("button", { name: "Refresh", exact: true });
  await expect(refresh).toBeEnabled();
  await refresh.click();
}

test("signing in with Enable TigerSync off keeps TigerSync from syncing until it is turned on", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeSchoolLogin();
  const events: string[] = [];
  backendHandler.respond = recordTigerSync(events);

  const login = await loginScreen(page);
  const toggle = login.getByRole("switch", { name: "Enable TigerSync", exact: true });
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await expect(await signInToSchool(page)).toHaveCount(0);

  await refreshClassTable(page);
  await expect.poll(() => events).toContain("preferences:off");
  const settings = await openSettings(desktop, page, "tigersync");
  const master = settings.getByRole("switch", { name: "Sync course information" });
  await expect(master).not.toBeChecked();

  await master.click();
  await expect.poll(() => events.some(isSyncRequest)).toBe(true);
  const turnedOn = events.indexOf("preferences:on");
  expect(turnedOn).toBeGreaterThan(-1);
  expect(events.slice(0, turnedOn).every((event) => event === "preferences:off")).toBe(true);
});

test("signing in with Enable TigerSync on syncs as usual", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeSchoolLogin();
  const events: string[] = [];
  backendHandler.respond = recordTigerSync(events);

  const login = await loginScreen(page);
  await expect(login.getByRole("switch", { name: "Enable TigerSync", exact: true })).toBeChecked();
  await expect(login.getByRole("switch", { name: "Enable TigerSync", exact: true })).toHaveAccessibleDescription(
    "TigerSync lets you sync your chosen information across all your devices that have TigerSync turned on. " +
    "Information not enabled for TigerSync stays on this device only.",
  );
  await expect(await signInToSchool(page)).toHaveCount(0);

  await refreshClassTable(page);
  await expect.poll(() => events.some(isSyncRequest)).toBe(true);
  expect(events).not.toContain("preferences:off");
  const settings = await openSettings(desktop, page, "tigersync");
  await expect(settings.getByRole("switch", { name: "Sync course information" })).toBeChecked();
});

test("Check server status opens the TigerDuck status page in the browser", async ({ desktop, page }) => {
  await desktop.evaluate(({ shell }) => {
    shell.openExternal = async (url) => {
      Reflect.set(shell, "testBrowserNavigation", url);
    };
  });
  const login = await loginScreen(page);
  await login.getByRole("button", { name: "Check server status", exact: true }).click();
  await expect.poll(() => desktop.evaluate(({ shell }) => Reflect.get(shell, "testBrowserNavigation")))
    .toBe("https://status.tigerduck.app/");
  await expect(login).toBeVisible();
});
