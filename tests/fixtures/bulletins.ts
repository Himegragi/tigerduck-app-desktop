import type { ElectronApplication, Page } from "@playwright/test";
import type { RequestListener } from "node:http";
import { expect, test as network } from "./network";
import { fakeSchoolLogin, withFakeTigerDuckLogin } from "./school-login";
import { signInToSchool } from "./sign-in";

export function bulletinBackend(respond: RequestListener): RequestListener {
  return withFakeTigerDuckLogin((request, response) => {
    if (request.url?.startsWith("/v4/bulletins")) return respond(request, response);
    response.writeHead(404).end();
  });
}

/** A backend that still accepts public requests during the rollout. */
export const test = network.extend<{ bulletinHandler: { respond: RequestListener } }>({
  bulletinHandler: async ({ backendHandler, schoolHandler }, use) => {
    schoolHandler.respond = fakeSchoolLogin();
    const handler = { respond: backendHandler.respond };
    backendHandler.respond = bulletinBackend((request, response) => handler.respond(request, response));
    await use(handler);
  },
});

export async function showBulletins(page: Page) {
  await page.getByRole("navigation").getByRole("button", { name: /^(公告|Announcements)$/ }).click();
}

export async function signInAndShowBulletins(page: Page) {
  await expect(await signInToSchool(page)).toHaveCount(0);
  await showBulletins(page);
}

/** The production bundle ignores test origins. Route only real school URLs to the fixture. */
export async function serveProductionSchool(desktop: ElectronApplication, schoolOrigin: string) {
  await desktop.evaluate((_electron, origin) => {
    const network = globalThis.fetch;
    globalThis.fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (!url.hostname.endsWith(".ntust.edu.tw")) return network(input, init);
      const headers = new Headers(init?.headers);
      headers.set("x-tigerduck-test-school-origin", url.origin);
      return network(origin + url.pathname + url.search, {
        headers, method: init?.method, body: init?.body, redirect: "manual",
      });
    };
  }, schoolOrigin);
}

export { expect };
