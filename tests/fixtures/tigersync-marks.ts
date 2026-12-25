import { expect, type Page } from "@playwright/test";
import type { RequestListener } from "node:http";
import { fakeTeachingTerm } from "./moodle-assignments";
import { fakeDeviceRegistration, withFakeTigerDuckLogin } from "./school-login";
import { loginScreen, signInToSchool } from "./sign-in";

// English-language helpers for specs that need assignment marks TigerSync does or does not hold.

/** A TigerSync server that accepts every assignment mark, recording each one it receives. */
export function fakeMarkRecordingTigerSync() {
  const sent: string[] = [];
  let revision = 1;
  const respond: RequestListener = withFakeTigerDuckLogin(async (request, response) => {
    const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    const reply = (status: number, body: unknown) =>
      response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    if (path === "/v4/settings/schedule_display" || path === "/v4/settings/pen_pals") {
      // A never-written settings document (schedule_display #206, pen_pals #219) reads as
      // empty on the Mac backend: 404 with this error code, not a bare 404.
      request.resume();
      return request.method === "PUT"
        ? reply(200, { revision: 1 }) : reply(404, { error: "settings_document_not_found" });
    }
    if (path === "/v4/devices/register") return reply(200, fakeDeviceRegistration);
    if (path.endsWith("/preferences")) return reply(200, {});
    if (path === "/v4/sync/revision") return reply(200, { revision });
    if (path === "/v4/sync") return reply(409, { error: "sync_revision_expired" });
    if (path === "/v4/sync/full") return reply(200, {
      current_revision: revision, courses: [], course_overrides: [], assignments: [], assignment_overrides: [],
    });
    if (path === "/v4/sync/assignments/upload") return reply(200, { upserted: 1 });
    if (!/^\/v4\/sync\/assignments\/\d+\/override$/.test(path)) return fakeTeachingTerm(request, response);
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const { local_status: mark } = JSON.parse(Buffer.concat(chunks).toString()) as { local_status: string };
    sent.push(mark);
    revision++;
    return reply(200, { local_status: mark, applied: true, local_status_hlc: revision });
  });
  return { respond, sent };
}

export function upcomingAssignments(page: Page) {
  return page.getByRole("region", { name: "Upcoming Assignments", exact: true });
}

export async function markComplete(page: Page, title: string) {
  await upcomingAssignments(page).getByRole("button", { name: new RegExp(`^${title}`) }).click({ button: "right" });
  await page.getByRole("menu", { name: title, exact: true })
    .getByRole("menuitem", { name: "Mark complete", exact: true }).click();
  await expect(upcomingAssignments(page).getByText("No incomplete assignments", { exact: true })).toBeVisible();
}

export async function signInWithTigerSyncOff(page: Page) {
  const login = await loginScreen(page);
  await login.getByRole("switch", { name: "Enable TigerSync", exact: true }).uncheck();
  await expect(await signInToSchool(page)).toHaveCount(0);
}
