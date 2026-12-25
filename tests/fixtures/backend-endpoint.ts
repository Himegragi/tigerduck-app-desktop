import type { Page } from "@playwright/test";
import { once } from "node:events";
import { createServer, type IncomingHttpHeaders, type RequestListener } from "node:http";

/** Answers the probe the Mac app runs before it accepts an endpoint (EndpointHealthCheck). */
export const tigerDuckMeta: RequestListener = (request, response) => {
  const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
  const body = {
    "/health": { status: "ok", env: "test" },
    "/version": { version: "test", api_base_path: "/v3", api_v4_base_path: "/v4" },
  }[path];
  if (!body) return response.writeHead(404).end();
  response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
};

/** A second fake backend on loopback HTTP that records the requests it is sent. */
export async function otherBackend(respond: RequestListener = tigerDuckMeta) {
  const paths: string[] = [];
  const requests: Array<{ method?: string; path: string; headers: IncomingHttpHeaders }> = [];
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    paths.push(path);
    requests.push({ method: request.method, path, headers: request.headers });
    respond(request, response);
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test server address");
  return {
    origin: `http://127.0.0.1:${address.port}`,
    paths,
    requests,
    [Symbol.asyncDispose]: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function appMessages(page: Page) {
  return page.evaluate(async () => (await window.tigerDuck.getLocalization()).messages);
}

/** The Other tab's "Change endpoint" section, named in the app's current language. */
export async function endpointChangeSection(settings: Page) {
  const messages = await appMessages(settings);
  return settings.getByRole("region", { name: messages.settings_api_endpoint_change_title, exact: true });
}

/** Types `value` into the Other tab's endpoint field and saves it. Returns the "Change endpoint" section. */
export async function saveEndpoint(settings: Page, value: string) {
  const messages = await appMessages(settings);
  const change = await endpointChangeSection(settings);
  await change.getByRole("textbox", { name: messages.settings_api_endpoint, exact: true }).fill(value);
  await change.getByRole("button", { name: messages.action_save, exact: true }).click();
  return change;
}

/** The alert that asks before the app moves to another backend (Mac's EndpointChangeAlert). */
export async function endpointChangeAlert(settings: Page) {
  const messages = await appMessages(settings);
  return settings.getByRole("alertdialog", { name: messages.settings_api_endpoint_change_alert_title, exact: true });
}

/** Agrees, in the open alert, to move to the other backend. */
export async function confirmEndpointChange(settings: Page) {
  const messages = await appMessages(settings);
  await (await endpointChangeAlert(settings))
    .getByRole("button", { name: messages.settings_api_endpoint_change_alert_confirm, exact: true }).click();
}

/** Saves `value` and agrees to move to that backend. Returns the "Change endpoint" section. */
export async function changeEndpoint(settings: Page, value: string) {
  const change = await saveEndpoint(settings, value);
  await confirmEndpointChange(settings);
  return change;
}
