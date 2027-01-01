import { fakeAssignmentSchool } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { signOutButton } from "./fixtures/settings";
import { loginScreen, signInToSchool } from "./fixtures/sign-in";
import { fakeMarkRecordingTigerSync, ignoreAssignment, signInWithTigerSyncOff, upcomingAssignments } from "./fixtures/tigersync-marks";

test.use({ systemLanguages: ["en-US"] });

// Like the Mac app (MacAccountSettingsView, SignOutCheck), Sign out asks first only when signing
// out would delete data TigerSync does not hold, and says so in one fixed sentence.

test("Sign out asks first when a mark is not synced with TigerSync, and Cancel keeps the student signed in", async ({
  desktop, page, backendHandler, schoolHandler,
}) => {
  schoolHandler.respond = fakeAssignmentSchool();
  backendHandler.respond = fakeMarkRecordingTigerSync().respond;
  await signInWithTigerSyncOff(page);
  await ignoreAssignment(page, "Graph traversal");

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
  backendHandler.respond = fakeMarkRecordingTigerSync().respond;
  await signInWithTigerSyncOff(page);
  await ignoreAssignment(page, "Graph traversal");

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
  const tigerSync = fakeMarkRecordingTigerSync();
  backendHandler.respond = tigerSync.respond;
  await expect(await signInToSchool(page)).toHaveCount(0);
  await ignoreAssignment(page, "Graph traversal");
  await expect.poll(() => tigerSync.sent).toEqual(["archived"]);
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
  backendHandler.respond = fakeMarkRecordingTigerSync().respond;
  await signInWithTigerSyncOff(page);
  await expect(upcomingAssignments(page).getByRole("button", { name: /^Graph traversal/ })).toBeVisible();

  const signOut = await signOutButton(desktop, page);
  const settings = signOut.page();
  await signOut.click();
  await expect(await loginScreen(page)).toBeVisible();
  await expect(settings.getByText("Not signed in", { exact: true })).toBeVisible();
  await expect(settings.getByRole("alertdialog")).toHaveCount(0);
});
