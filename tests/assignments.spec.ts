import { withDesktop } from "./fixtures/electron";
import {
  assignmentFilter, assignmentRow, assignmentTitles, revisitHome, upcomingAssignments,
} from "./fixtures/home-assignments";
import { advanceMainClock } from "./fixtures/main-clock";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { pausePageClockAt } from "./fixtures/page-clock";
import { fakeSchoolLogin } from "./fixtures/school-login";
import { signOutInSettings } from "./fixtures/settings";
import { loginScreen, signInToSchool } from "./fixtures/sign-in";
import { fakeEmptyTigerSync } from "./fixtures/tigersync";
import { quiet, switchAwayAndBack } from "./fixtures/window-return";

// How the app fetches Moodle assignments, seen through Home's assignment list.

test.use({ systemLanguages: ["en-US"] });

const startTime = Date.parse("2026-07-01T10:00:00Z");
const retryTest = test.extend({
  desktopOptions: async ({ desktopOptions }, use) => {
    await use({ ...desktopOptions, mainClockStartsAt: startTime, testKeystore: "available" });
  },
});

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
  await pausePageClockAt(page, startTime + 1_000);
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
    await pausePageClockAt(page, startTime + 1_000);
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

retryTest("Home keeps saved assignments through Moodle's 1, 3 and 5 second retry waits", async ({
  desktop, page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = fakeEmptyTigerSync({}, fakeTeachingTerm);
  schoolHandler.respond = fakeAssignmentSchool();
  await signInToSchool(page);
  const status = page.getByRole("button", { name: "Sync status" });
  const progress = page.getByRole("status", { name: "Sync status" });
  await assignmentFilter(page, "All").click();
  await expect(assignmentTitles(page)).toHaveText(["Graph traversal", "Group network report"]);

  // Moodle stops answering; the refresh holds its request until the list has been checked.
  const offlineRequest = Promise.withResolvers<void>();
  const disconnect = Promise.withResolvers<void>();
  const live = fakeAssignmentSchool();
  let reads = 0;
  schoolHandler.respond = (request, response) => {
    if (!request.url?.includes("wsfunction=core_webservice_get_site_info")) return live(request, response);
    reads++;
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
  const refresh = page.getByRole("button", { name: "Refresh", exact: true });
  for (const [index, delay] of [1000, 3000, 5000].entries()) {
    await expect(refresh).toBeEnabled();
    await expect(progress).toHaveAccessibleDescription("Syncing…");
    await expect(status).toHaveCount(0);
    await advanceMainClock(desktop, delay - 1);
    expect(reads).toBe(index + 1);
    await advanceMainClock(desktop, 1);
    await expect.poll(() => reads).toBe(index + 2);
  }
  await expect(status).toHaveAccessibleDescription("Failed");
  await advanceMainClock(desktop, 10_000);
  expect(reads).toBe(4);
  await expect(assignmentTitles(page)).toHaveText(["Graph traversal", "Group network report"]);

  schoolHandler.respond = fakeAssignmentSchool({ reportTitle: "Revised network report" });
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(assignmentTitles(page)).toHaveText(["Graph traversal", "Revised network report"]);
  await expect(page.getByRole("button", { name: "Refresh", exact: true })).toBeEnabled();
  await expect(status).toHaveCount(0);
  await expect(progress).toHaveCount(0);
});

for (const action of ["button", "shortcut"] as const) {
  retryTest(`The Refresh ${action} ends a Moodle retry wait without restarting the assignment refresh`, async ({
    desktop, page, backendHandler, schoolHandler,
  }) => {
    backendHandler.respond = fakeEmptyTigerSync({}, fakeTeachingTerm);
    const live = fakeAssignmentSchool();
    schoolHandler.respond = live;
    await signInToSchool(page);
    await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);
    const refresh = page.getByRole("button", { name: "Refresh", exact: true });
    const status = page.getByRole("button", { name: "Sync status" });
    await expect(refresh).toBeEnabled();

    let siteInfo = 0;
    let lists = 0;
    const recovered = fakeAssignmentSchool({ reportTitle: "Revised network report", reportSubmitted: false });
    schoolHandler.respond = (request, response) => {
      if (request.url?.includes("wsfunction=core_webservice_get_site_info")) siteInfo++;
      if (request.url?.includes("wsfunction=mod_assign_get_assignments") && ++lists === 1) {
        return response.writeHead(503).end();
      }
      return recovered(request, response);
    };
    await refresh.click();
    await expect.poll(() => lists).toBe(1);
    await expect(refresh).toBeEnabled();
    await expect(page.getByRole("status", { name: "Sync status" })).toHaveAccessibleDescription("Syncing…");
    await expect(status).toHaveCount(0);
    await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);
    // The clock has not moved. Only Refresh can start the next attempt.
    if (action === "button") await refresh.click();
    else await page.keyboard.press("Control+R");
    await expect(assignmentTitles(page)).toHaveText(["Graph traversal", "Revised network report"]);
    await expect(page.getByRole("status", { name: "Sync status" })).toHaveCount(0);
    await expect(status).toHaveCount(0);
    await advanceMainClock(desktop, 9000);
    expect({ siteInfo, lists }).toEqual({ siteInfo: 1, lists: 2 });
  });
}

retryTest("signing out during a Moodle retry wait stops the old refresh", async ({
  desktop, page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = fakeEmptyTigerSync({}, fakeTeachingTerm);
  schoolHandler.respond = fakeAssignmentSchool();
  await signInToSchool(page);
  await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);
  const refresh = page.getByRole("button", { name: "Refresh", exact: true });
  const progress = page.getByRole("status", { name: "Sync status" });
  await expect(refresh).toBeEnabled();

  const live = fakeAssignmentSchool();
  const reads: { at: number }[] = [];
  schoolHandler.respond = (request, response) => {
    if (!request.url?.includes("wsfunction=core_webservice_get_site_info")) return live(request, response);
    reads.push({ at: Date.now() });
    return response.writeHead(503).end();
  };
  await refresh.click();
  await expect.poll(() => reads.length).toBe(1);
  await expect(progress).toHaveAccessibleDescription("Syncing…");
  await expect(refresh).toBeEnabled();
  await signOutInSettings(desktop, page);
  // The click only starts the sign-out, which stops the refresh when it is through.
  await expect(await loginScreen(page)).toBeVisible();
  await advanceMainClock(desktop, 9000);
  await expect(upcomingAssignments(page)).toHaveCount(0);
  await quiet(reads);
  expect(reads).toHaveLength(1);
});

retryTest("Home waits for connectivity and reads Moodle once the network returns", async ({
  desktop, page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = fakeEmptyTigerSync({}, fakeTeachingTerm);
  schoolHandler.respond = fakeAssignmentSchool();
  await signInToSchool(page);
  await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);
  const refresh = page.getByRole("button", { name: "Refresh", exact: true });
  const progress = page.getByRole("status", { name: "Sync status" });
  await expect(refresh).toBeEnabled();

  const live = fakeAssignmentSchool({ reportTitle: "Revised network report", reportSubmitted: false });
  let reads = 0;
  let posts = 0;
  schoolHandler.respond = (request, response) => {
    if (request.url?.includes("wsfunction=core_webservice_get_site_info")) reads++;
    if (request.method === "POST" && request.url?.startsWith("/account/login")) posts++;
    return live(request, response);
  };
  await desktop.evaluate(({ net }) => { net.isOnline = () => false; });
  await refresh.click();
  await expect(progress).toHaveAccessibleDescription("Syncing…");
  await expect(refresh).toBeEnabled();
  expect(reads).toBe(0);
  await desktop.evaluate(({ net }) => { net.isOnline = () => true; });
  await advanceMainClock(desktop, 1000);
  await expect(assignmentTitles(page)).toHaveText(["Graph traversal", "Revised network report"]);
  expect({ reads, posts }).toEqual({ reads: 1, posts: 0 });
});

for (const retryAfter of [false, true]) {
  retryTest(`an invalid Moodle token in HTTP 503 renews and reloads assignments${retryAfter ? " with Retry-After" : ""}`, async ({
    page, backendHandler, schoolHandler,
  }) => {
    backendHandler.respond = fakeEmptyTigerSync({}, fakeTeachingTerm);
    schoolHandler.respond = fakeAssignmentSchool();
    await signInToSchool(page);
    await assignmentFilter(page, "All").click();
    await expect(assignmentTitles(page)).toHaveText(["Graph traversal", "Group network report"]);
    const refresh = page.getByRole("button", { name: "Refresh", exact: true });
    await expect(refresh).toBeEnabled();

    const revised = fakeAssignmentSchool({
      reportTitle: "Revised network report",
      webserviceToken: "fixture-renewed-assignment-token",
    });
    const requests = { siteInfo: 0, school: 0, moodle: 0 };
    schoolHandler.respond = (request, response) => {
      const url = new URL(request.url ?? "/", "http://localhost");
      if (request.method === "POST" && url.pathname === "/account/login") {
        if (url.searchParams.get("service") === "moodle") requests.moodle++;
        else requests.school++;
      }
      if (url.searchParams.get("wsfunction") === "core_webservice_get_site_info" && ++requests.siteInfo === 1) {
        request.resume();
        return response.writeHead(503, {
          "content-type": "application/json",
          ...(retryAfter && { "retry-after": "300" }),
        }).end(JSON.stringify({ exception: "moodle_exception", errorcode: "invalidtoken" }));
      }
      return revised(request, response);
    };

    await refresh.click();
    await expect(assignmentTitles(page)).toHaveText(["Graph traversal", "Revised network report"]);
    await expect(page.getByRole("button", { name: "Sync status" })).toHaveCount(0);
    expect(requests).toEqual({ siteInfo: 2, school: 0, moodle: 1 });
  });
}

for (const failure of ["maintenance", "login refusal"]) {
  retryTest(`Moodle ${failure} ends the assignment read immediately`, async ({
    page, backendHandler, schoolHandler,
  }) => {
    backendHandler.respond = fakeEmptyTigerSync({}, fakeTeachingTerm);
    const live = fakeAssignmentSchool();
    schoolHandler.respond = live;
    await signInToSchool(page);
    await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);
    const refresh = page.getByRole("button", { name: "Refresh", exact: true });
    const status = page.getByRole("button", { name: "Sync status" });
    await expect(refresh).toBeEnabled();
    await expect(status).toHaveCount(0);

    let reads = 0;
    let posts = 0;
    schoolHandler.respond = (request, response) => {
      if (request.method === "POST" && request.url?.startsWith("/account/login")) posts++;
      if (!request.url?.includes("wsfunction=core_webservice_get_site_info")) return live(request, response);
      reads++;
      return failure === "maintenance"
        ? response.writeHead(503, { "retry-after": "300" }).end("Maintenance")
        : response.writeHead(503, { "content-type": "application/json" }).end(JSON.stringify({ errorcode: "invalidlogin" }));
    };
    await refresh.click();
    await expect.poll(() => reads).toBe(1);
    await expect(status).toHaveAccessibleDescription("Failed");
    expect(posts).toBe(0);
    await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);
  });
}

for (const postTiming of ["already active", "started and finished during the read"] as const) {
  retryTest(`a Moodle read does not retry when a saved-password post was ${postTiming}`, async ({
    desktop, page, backendHandler, schoolHandler,
  }) => {
    backendHandler.respond = fakeEmptyTigerSync({}, fakeTeachingTerm);
    const live = fakeAssignmentSchool();
    schoolHandler.respond = live;
    await signInToSchool(page);
    await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);
    const refresh = page.getByRole("button", { name: "Refresh", exact: true });
    const status = page.getByRole("button", { name: "Sync status" });
    await expect(refresh).toBeEnabled();

    const readStarted = Promise.withResolvers<void>();
    const postStarted = Promise.withResolvers<void>();
    const failRead = Promise.withResolvers<void>();
    const refusePost = Promise.withResolvers<void>();
    const refusal = fakeSchoolLogin({ studentIds: [] });
    let reads = 0;
    let posts = 0;
    schoolHandler.respond = (request, response) => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      const scoreLogin = "/account/login?service=score";
      if (url.pathname.startsWith("/StuScoreQueryServ/")) {
        return response.writeHead(302, { location: `https://ssoam2.ntust.edu.tw${scoreLogin}` }).end();
      }
      if (request.url === scoreLogin && request.method === "POST") {
        posts++;
        postStarted.resolve();
        return void refusePost.promise.then(() => refusal(request, response));
      }
      if (url.searchParams.get("wsfunction") === "core_webservice_get_site_info") {
        reads++;
        readStarted.resolve();
        return void failRead.promise.then(() => response.writeHead(503).end());
      }
      return live(request, response);
    };

    const navigation = page.getByRole("navigation");
    try {
      if (postTiming !== "already active") {
        await refresh.click();
        await readStarted.promise;
      }
      await navigation.getByRole("button", { name: "More", exact: true }).click();
      await page.getByRole("region", { name: "Academic", exact: true })
        .getByRole("button", { name: "Scores", exact: true }).click();
      await postStarted.promise;
      if (postTiming !== "already active") {
        refusePost.resolve();
        await expect(page.getByRole("main").getByRole("alert")).toBeVisible();
      }
      await navigation.getByRole("button", { name: "Home", exact: true }).click();
      // Home asks for a refresh as it shows the saved list, and the round trip ends after main has it.
      // Failed before that, the held read would not be the one Home joins, and Home would start another.
      await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);
      await page.evaluate(() => window.tigerDuck.getSchoolStudentId());
      await readStarted.promise;
      failRead.resolve();
      if (postTiming === "already active") {
        // The score request is still held. Any concurrent Moodle failure stays noninteractive.
        const progress = page.getByRole("status", { name: "Sync status" });
        await expect(progress).toHaveAccessibleDescription("Syncing…");
        await expect(progress.locator("svg")).toHaveCSS("stroke", "rgb(181, 44, 55)");
        await expect(status).toHaveCount(0);
      }
    } finally {
      failRead.resolve();
      refusePost.resolve();
    }
    await expect(status).toHaveAccessibleDescription("Failed");
    await status.click();
    const details = page.getByRole("group", { name: "Sync status" });
    const moodle = details.getByRole("term").filter({ hasText: /^Moodle$/ }).locator("..");
    await expect(moodle.getByRole("definition")).toHaveText("Failed");
    await page.keyboard.press("Escape");
    await advanceMainClock(desktop, 9000);
    expect({ reads, posts }).toEqual({ reads: 1, posts: 1 });
    await expect(assignmentTitles(page)).toHaveText(["Graph traversal"]);
  });
}

test("signing out clears the assignments Home saved, so the next student never sees them", async ({
  desktop, page, backendHandler, schoolHandler,
}) => {
  test.slow(); // Over 10 seconds of real time even on an idle computer.
  backendHandler.respond = fakeEmptyTigerSync({}, fakeTeachingTerm);
  const live = fakeAssignmentSchool();
  schoolHandler.respond = live;
  await signInToSchool(page);
  const status = page.getByRole("button", { name: "Sync status" });
  await assignmentFilter(page, "All").click();
  await expect(assignmentTitles(page)).toHaveText(["Graph traversal", "Group network report"]);

  await signOutInSettings(desktop, page);
  // Moodle is offline at the next sign-in, so only a saved copy could fill Home's list.
  schoolHandler.respond = (request, response) => {
    if (request.url?.startsWith("/webservice/rest/server.php")) return request.socket.destroy();
    return live(request, response);
  };
  await signInToSchool(page);

  await expect(status).toHaveAccessibleDescription("Failed", { timeout: 15_000 });
  await assignmentFilter(page, "All").click();
  await expect(upcomingAssignments(page)).toBeVisible();
  await expect(assignmentTitles(page)).toHaveCount(0);
});
