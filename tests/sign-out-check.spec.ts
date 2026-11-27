import type { Page } from "@playwright/test";
import type { RequestListener } from "node:http";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { withFakeTigerDuckLogin } from "./fixtures/school-login";
import { signOutButton } from "./fixtures/settings";
import { loginScreen, signInToSchool } from "./fixtures/sign-in";

test.use({ systemLanguages: ["en-US"] });

// Like the Mac app (MacAccountSettingsView, SignOutCheck), Sign out asks first only when signing
// out would delete data TigerSync does not hold, and says so in one fixed sentence.

/** A TigerSync server that accepts every assignment mark, recording each one it receives. */
function fakeTigerSync() {
  const sent: string[] = [];
  let revision = 1;
  const respond: RequestListener = withFakeTigerDuckLogin(async (request, response) => {
    const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    const reply = (status: number, body: unknown) =>
      response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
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

function upcomingAssignments(page: Page) {
  return page.getByRole("region", { name: "Upcoming Assignments", exact: true });
}

async function markComplete(page: Page, title: string) {
  await upcomingAssignments(page).getByRole("button", { name: new RegExp(`^${title}`) }).click({ button: "right" });
  await page.getByRole("menu", { name: title, exact: true })
    .getByRole("menuitem", { name: "Mark complete", exact: true }).click();
  await expect(upcomingAssignments(page).getByText("No incomplete assignments", { exact: true })).toBeVisible();
}

async function signInWithTigerSyncOff(page: Page) {
  const login = await loginScreen(page);
  await login.getByRole("switch", { name: "Enable TigerSync", exact: true }).uncheck();
  await expect(await signInToSchool(page)).toHaveCount(0);
}

test("Sign out asks first when a mark is not synced with TigerSync, and Cancel keeps the student signed in", async ({
  desktop, page, backendHandler, schoolHandler,
}) => {
  schoolHandler.respond = fakeAssignmentSchool();
  backendHandler.respond = fakeTigerSync().respond;
  await signInWithTigerSyncOff(page);
  await markComplete(page, "Graph traversal");

  const signOut = await signOutButton(desktop, page);
  const settings = signOut.page();
  await signOut.click();
  const alert = settings.getByRole("alertdialog", { name: "Sign out", exact: true });
  await expect(alert).toBeVisible();
  await expect(alert).toHaveAccessibleDescription("Data not synced with TigerSync will be deleted.");
  await expect(alert.getByRole("button")).toHaveText(["Cancel", "Sign out"]);

  await alert.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(alert).toHaveCount(0);
  await expect(settings.getByText("Signed in to NTUST SSO", { exact: true })).toBeVisible();
  await expect(await loginScreen(page)).toHaveCount(0);
  await expect(upcomingAssignments(page).getByText("No incomplete assignments", { exact: true })).toBeVisible();
});

test("confirming Sign out signs out and deletes the marks TigerSync did not hold", async ({
  desktop, page, backendHandler, schoolHandler,
}) => {
  schoolHandler.respond = fakeAssignmentSchool();
  backendHandler.respond = fakeTigerSync().respond;
  await signInWithTigerSyncOff(page);
  await markComplete(page, "Graph traversal");

  const signOut = await signOutButton(desktop, page);
  const settings = signOut.page();
  await signOut.click();
  const alert = settings.getByRole("alertdialog", { name: "Sign out", exact: true });
  await alert.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(alert).toHaveCount(0);
  await expect(settings.getByText("Not signed in", { exact: true })).toBeVisible();
  await expect(await loginScreen(page)).toBeVisible();

  await signInWithTigerSyncOff(page);
  await expect(upcomingAssignments(page).getByRole("button", { name: /^Graph traversal/ })).toBeVisible();
});

test("Sign out signs out at once when TigerSync holds every mark", async ({
  desktop, page, backendHandler, schoolHandler,
}) => {
  schoolHandler.respond = fakeAssignmentSchool();
  const tigerSync = fakeTigerSync();
  backendHandler.respond = tigerSync.respond;
  await expect(await signInToSchool(page)).toHaveCount(0);
  await markComplete(page, "Graph traversal");
  await expect.poll(() => tigerSync.sent).toEqual(["locally_completed"]);
  // The mark counts as synced once TigerSync's reply is saved.
  await expect.poll(() => page.evaluate(() => window.tigerDuck.deletesUnsyncedData())).toBe(false);

  const signOut = await signOutButton(desktop, page);
  const settings = signOut.page();
  await signOut.click();
  await expect(await loginScreen(page)).toBeVisible();
  await expect(settings.getByText("Not signed in", { exact: true })).toBeVisible();
  await expect(settings.getByRole("alertdialog")).toHaveCount(0);
});

test("Sign out signs out at once when nothing was changed with TigerSync off", async ({
  desktop, page, backendHandler, schoolHandler,
}) => {
  schoolHandler.respond = fakeAssignmentSchool();
  backendHandler.respond = fakeTigerSync().respond;
  await signInWithTigerSyncOff(page);
  await expect(upcomingAssignments(page).getByRole("button", { name: /^Graph traversal/ })).toBeVisible();

  const signOut = await signOutButton(desktop, page);
  const settings = signOut.page();
  await signOut.click();
  await expect(await loginScreen(page)).toBeVisible();
  await expect(settings.getByText("Not signed in", { exact: true })).toBeVisible();
  await expect(settings.getByRole("alertdialog")).toHaveCount(0);
});
