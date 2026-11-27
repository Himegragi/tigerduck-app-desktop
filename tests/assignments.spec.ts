import { withDesktop } from "./fixtures/electron";
import {
  assignmentFilter, assignmentRow, assignmentTitles, revisitHome, upcomingAssignments,
} from "./fixtures/home-assignments";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { signOutInSettings } from "./fixtures/settings";
import { signInToSchool } from "./fixtures/sign-in";
import { fakeEmptyTigerSync } from "./fixtures/tigersync";
import { switchAwayAndBack } from "./fixtures/window-return";

// How the app fetches Moodle assignments, seen through Home's assignment list.

test.use({ systemLanguages: ["en-US"] });

const startTime = Date.parse("2026-07-01T10:00:00Z");

test("All assignments move past-due work below upcoming work on the minute tick", async ({
  page, backendHandler, schoolHandler,
}) => {
  await page.clock.install({ time: startTime });
  backendHandler.respond = fakeTeachingTerm;
  schoolHandler.respond = fakeAssignmentSchool({
    graphDueAt: startTime / 1000 + 30,
    reportDueAt: startTime / 1000 + 3600,
  });
  await signInToSchool(page);
  await assignmentFilter(page, "All").click();

  await expect(assignmentTitles(page)).toHaveText(["Graph traversal", "Group network report"]);
  await page.clock.fastForward(60_000);
  await expect(assignmentTitles(page)).toHaveText(["Group network report", "Graph traversal"], { timeout: 1500 });
});

test("Incomplete includes new assignments whose submission status Moodle did not return", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = fakeTeachingTerm;
  schoolHandler.respond = fakeAssignmentSchool({ failReportStatus: true });
  await signInToSchool(page);

  await expect(assignmentFilter(page, "Incomplete")).toHaveAttribute("aria-pressed", "true");
  await expect(assignmentTitles(page)).toHaveText(["Graph traversal", "Group network report"]);
  await expect(assignmentRow(page, "Group network report").locator(".home-assignment-badge")).toHaveCount(0);
});

test("a partial refresh shows changed assignments and keeps their last known submission status", async ({
  page, backendHandler, schoolHandler,
}) => {
  await page.clock.install({ time: startTime });
  await page.clock.pauseAt(startTime + 1_000);
  backendHandler.respond = fakeTeachingTerm;
  schoolHandler.respond = fakeAssignmentSchool();
  await signInToSchool(page);
  await assignmentFilter(page, "All").click();
  await expect(assignmentRow(page, "Group network report").getByText("Submitted", { exact: true })).toBeVisible();

  schoolHandler.respond = fakeAssignmentSchool({ reportTitle: "Revised network report", failReportStatus: true });
  // Returning to the window refreshes Moodle assignments once a minute has passed.
  await page.clock.fastForward(60_000);
  await switchAwayAndBack(page);

  await expect(assignmentTitles(page)).toHaveText(["Graph traversal", "Revised network report"]);
  await expect(assignmentRow(page, "Revised network report").getByText("Submitted", { exact: true })).toBeVisible();
});

test("refreshing assignments after Moodle expires signs in again and uses the new token", async ({
  backendHandler, backendOrigin, schoolHandler, schoolOrigin, systemLanguages,
}, testInfo) => {
  backendHandler.respond = fakeTeachingTerm;
  schoolHandler.respond = fakeAssignmentSchool();
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await page.clock.install({ time: startTime });
    await page.clock.pauseAt(startTime + 1_000);
    const login = await signInToSchool(page);
    await assignmentFilter(page, "All").click();
    await expect(assignmentTitles(page)).toHaveText(["Graph traversal", "Group network report"]);

    schoolHandler.respond = fakeAssignmentSchool({
      webserviceToken: "fixture-replacement-token",
      reportTitle: "Updated group network report",
    });
    await page.clock.fastForward(60_000);
    await switchAwayAndBack(page);
    await expect(assignmentTitles(page)).toHaveText(["Graph traversal", "Updated group network report"]);
    await expect(login).toHaveCount(0);
    await expect(upcomingAssignments(page).getByRole("alert")).toHaveCount(0);
  }, testInfo, {
    systemLanguages,
    testEndpoints: { school: schoolOrigin, backend: backendOrigin },
    testKeystore: "available",
  });
});

test("assignments combine the cached school roster and live Moodle courses during a selection outage", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = fakeTeachingTerm;
  // Moodle files the Networks course under last term; only the school roster says it is taken this term.
  const moodle = fakeAssignmentSchool({ networkCourseTerm: "1141" });
  schoolHandler.respond = (request, response) => {
    if (request.url === "/QueryCourse/api//courses") {
      return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify([
        { CourseNo: "CS200001", Semester: "1142", CourseName: "Networks", Node: "M1", ClassRoomNo: "TR-501" },
      ]));
    }
    return moodle(request, response);
  };
  await signInToSchool(page);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await expect(page.getByRole("table").getByRole("button", { name: /Networks/ })).toBeVisible();

  schoolHandler.respond = (request, response) => {
    if (request.url === "/QueryCourse/api/semestersinfo" || request.url === "/ChooseList/D01/D01") {
      return request.socket.destroy();
    }
    return moodle(request, response);
  };
  await revisitHome(page);
  await assignmentFilter(page, "All").click();

  await expect(assignmentTitles(page)).toHaveText(["Graph traversal", "Group network report"]);
  await expect(page.getByText("Old history homework", { exact: true })).toHaveCount(0);
});

test("Home keeps the saved assignments while Moodle is offline and updates them when it is reachable again", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = fakeEmptyTigerSync({}, fakeTeachingTerm);
  schoolHandler.respond = fakeAssignmentSchool();
  await signInToSchool(page);
  const status = page.getByRole("button", { name: "Sync status" });
  await expect(status).toHaveAccessibleDescription("OK");
  await assignmentFilter(page, "All").click();
  await expect(assignmentTitles(page)).toHaveText(["Graph traversal", "Group network report"]);

  // Moodle stops answering; the refresh holds its request until the list has been checked.
  const offlineRequest = Promise.withResolvers<void>();
  const disconnect = Promise.withResolvers<void>();
  const live = fakeAssignmentSchool();
  schoolHandler.respond = (request, response) => {
    if (!request.url?.startsWith("/webservice/rest/server.php")) return live(request, response);
    offlineRequest.resolve();
    void disconnect.promise.then(() => request.socket.destroy());
  };
  try {
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await offlineRequest.promise;
    await expect(assignmentTitles(page)).toHaveText(["Graph traversal", "Group network report"]);
  } finally {
    disconnect.resolve();
  }
  await expect(status).toHaveAccessibleDescription("Failed");
  await expect(assignmentTitles(page)).toHaveText(["Graph traversal", "Group network report"]);

  schoolHandler.respond = fakeAssignmentSchool({ reportTitle: "Revised network report" });
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(assignmentTitles(page)).toHaveText(["Graph traversal", "Revised network report"]);
  await expect(status).toHaveAccessibleDescription("OK");
});

test("signing out clears the assignments Home saved, so the next student never sees them", async ({
  desktop, page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = fakeEmptyTigerSync({}, fakeTeachingTerm);
  const live = fakeAssignmentSchool();
  schoolHandler.respond = live;
  await signInToSchool(page);
  const status = page.getByRole("button", { name: "Sync status" });
  await expect(status).toHaveAccessibleDescription("OK");
  await assignmentFilter(page, "All").click();
  await expect(assignmentTitles(page)).toHaveText(["Graph traversal", "Group network report"]);

  await signOutInSettings(desktop, page);
  // Moodle is offline at the next sign-in, so only a saved copy could fill Home's list.
  schoolHandler.respond = (request, response) => {
    if (request.url?.startsWith("/webservice/rest/server.php")) return request.socket.destroy();
    return live(request, response);
  };
  await signInToSchool(page);

  await expect(status).toHaveAccessibleDescription("Failed");
  await assignmentFilter(page, "All").click();
  await expect(upcomingAssignments(page)).toBeVisible();
  await expect(assignmentTitles(page)).toHaveCount(0);
});
