import type { Page } from "@playwright/test";
import { stat } from "node:fs/promises";
import { sep } from "node:path";
import { desktopProfilePath, skipStartupLogin, withDesktop } from "./fixtures/electron";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { fakePassword, fakeStudentId } from "./fixtures/school-login";

test.use({ systemLanguages: ["en-US"] });

async function openAssignments(page: Page) {
  await page.getByRole("button", { name: "Assignments", exact: true }).click();
}

async function showAllAssignments(page: Page) {
  await page.getByRole("group", { name: "Assignment filter" }).getByRole("button", { name: "All", exact: true }).click();
}

async function signInFromAssignments(page: Page) {
  await skipStartupLogin(page, "Skip for now");
  await openAssignments(page);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const login = page.getByRole("dialog", { name: "Sign in to school system" });
  await login.getByLabel("Student ID", { exact: true }).fill(fakeStudentId);
  await login.getByLabel("Password", { exact: true }).fill(fakePassword);
  await login.getByRole("button", { name: "Sign in", exact: true }).click();
}

test("opening an assignment shows its Moodle instructions and formal submission status", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = fakeTeachingTerm;
  schoolHandler.respond = fakeAssignmentSchool({
    graphIntro: "<p>Use <strong>breadth-first search</strong> &amp; explain the traversal order.</p>" +
      "<script>hidden script content</script>",
  });
  await signInFromAssignments(page);

  await page.getByRole("button", { name: "Graph traversal", exact: true }).click();
  const detail = page.getByRole("article", { name: "Graph traversal" });
  await expect(detail.getByText("Use breadth-first search & explain the traversal order.")).toBeVisible();
  await expect(detail.getByText("Not submitted yet")).toBeVisible();
  await expect(detail).not.toContainText("hidden script content");
});

test("assignment filter selection survives navigation for the app session", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = fakeTeachingTerm;
  schoolHandler.respond = fakeAssignmentSchool();
  await signInFromAssignments(page);

  const filters = page.getByRole("group", { name: "Assignment filter" });
  const ignored = filters.getByRole("button", { name: "Ignored", exact: true });
  await expect(filters.getByRole("button", { name: "Incomplete", exact: true })).toHaveAttribute("aria-pressed", "true");
  await ignored.click();
  await page.getByRole("button", { name: "Calendar", exact: true }).click();
  await openAssignments(page);
  await expect(ignored).toHaveAttribute("aria-pressed", "true", { timeout: 1500 });
});

test("All assignments move past-due work below upcoming work on the minute tick", async ({
  page, backendHandler, schoolHandler,
}) => {
  const time = new Date("2026-07-01T10:00:00Z");
  await page.clock.install({ time });
  backendHandler.respond = fakeTeachingTerm;
  schoolHandler.respond = fakeAssignmentSchool({
    graphDueAt: time.getTime() / 1000 + 30,
    reportDueAt: time.getTime() / 1000 + 3600,
  });
  await signInFromAssignments(page);
  await showAllAssignments(page);

  const titles = page.getByRole("listitem").getByRole("button", { name: /^(Graph traversal|Group network report)$/ });
  await expect(titles).toHaveText(["Graph traversal", "Group network report"]);
  await page.clock.fastForward(60_000);
  await expect(titles).toHaveText(["Group network report", "Graph traversal"], { timeout: 1500 });
});

test("Open in Moodle hands the assignment activity page to the system browser", async ({
  desktop, page, backendHandler, schoolHandler, schoolOrigin,
}) => {
  backendHandler.respond = fakeTeachingTerm;
  const school = fakeAssignmentSchool();
  schoolHandler.respond = (request, response) => {
    if (request.url === "/mod/assign/view.php?id=1011") return response.end("Graph traversal on Moodle");
    school(request, response);
  };
  await desktop.evaluate(({ shell }) => {
    shell.openExternal = async (url) => {
      const address = new URL(url);
      if (address.hostname !== "127.0.0.1") throw new Error("Expected the fake school host");
      const result = await fetch(address);
      Reflect.set(shell, "testMoodlePage", { url, body: await result.text() });
    };
  });
  await signInFromAssignments(page);

  await page.getByRole("button", { name: "Graph traversal", exact: true }).click();
  await page.getByRole("button", { name: "Open in Moodle", exact: true }).click({ timeout: 2500 });
  await expect.poll(() => desktop.evaluate(({ shell }) => Reflect.get(shell, "testMoodlePage"))).toEqual({
    url: `${schoolOrigin}/mod/assign/view.php?id=1011`,
    body: "Graph traversal on Moodle",
  });
});

test("a failed Moodle browser handoff leaves the assignment detail open without an alert", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  schoolHandler.respond = fakeAssignmentSchool();
  backendHandler.respond = fakeTeachingTerm;
  await desktop.evaluate(({ shell }) => {
    shell.openExternal = async () => { throw new Error("Fixture browser failure"); };
  });

  await signInFromAssignments(page);
  await page.getByRole("button", { name: "Graph traversal", exact: true }).click();
  const handoff = page.getByRole("button", { name: "Open in Moodle", exact: true });
  await handoff.click();
  await expect(handoff).toBeEnabled();
  await expect(page.getByRole("article", { name: "Graph traversal" }).getByRole("alert")).toHaveCount(0);
});

test("Moodle attachments open from the personal cache and sign-out clears it during another download", async ({
  desktop, page, backendHandler, schoolHandler,
}, testInfo) => {
  backendHandler.respond = fakeTeachingTerm;
  let downloads = 0;
  const streaming = Promise.withResolvers<void>();
  const disconnected = Promise.withResolvers<void>();
  const school = fakeAssignmentSchool({
    graphAttachments: [
      {
        filename: "Traversal map.png",
        fileurl: "https://moodle2.ntust.edu.tw/pluginfile.php/87/mod_assign/introattachment/0/Traversal%20map.png?token=stale",
        mimetype: "image/png",
      },
      { filename: "Untrusted notes.txt", fileurl: "https://example.org/pluginfile.php/notes.txt" },
    ],
  });
  schoolHandler.respond = async (request, response) => {
    if (!request.url?.startsWith("/webservice/pluginfile.php/")) return school(request, response);
    const body = [];
    for await (const chunk of request) body.push(chunk);
    if (request.url !== "/webservice/pluginfile.php/87/mod_assign/introattachment/0/Traversal%20map.png" ||
        request.method !== "POST" || new URLSearchParams(Buffer.concat(body).toString()).get("token") !==
        "fixture-webservice-token") {
      return response.writeHead(400).end();
    }
    response.writeHead(200, { "content-type": "image/png" });
    if (++downloads === 1) {
      response.end(Buffer.from("89504e470d0a1a0a", "hex"));
    } else {
      response.once("close", disconnected.resolve);
      response.write("Incomplete attachment");
      streaming.resolve();
    }
  };
  await desktop.evaluate(({ shell }) => {
    const fs = process.getBuiltinModule("node:fs/promises") as typeof import("node:fs/promises");
    shell.openPath = async (path) => {
      Reflect.set(shell, "testOpenedAttachment", { path, contents: await fs.readFile(path, "hex") });
      return "";
    };
  });
  await signInFromAssignments(page);

  await page.getByRole("button", { name: "Graph traversal", exact: true }).click();
  await expect(page.getByText("Attachments", { exact: true })).toBeVisible({ timeout: 2500 });
  await expect(page.getByText("Untrusted notes.txt")).toHaveCount(0);
  const attachment = page.getByRole("button", { name: "Traversal map.png", exact: true });
  await attachment.click();
  const openedFile = () => desktop.evaluate(({ shell }) =>
    Reflect.get(shell, "testOpenedAttachment") as { path: string; contents: string } | undefined);
  await expect.poll(openedFile).toMatchObject({ contents: "89504e470d0a1a0a" });
  const opened = (await openedFile())!;
  const personalCache = desktopProfilePath(testInfo, "feature-cache", "personal");
  expect(opened.path.slice(0, personalCache.length + 1)).toBe(personalCache + sep);

  await attachment.click();
  await streaming.promise;
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Sign in to school system" })).toBeVisible();
  await disconnected.promise;
  await expect(stat(personalCache)).rejects.toMatchObject({ code: "ENOENT" });
});

test("an attachment with a safe extension and MIME type still requires saving if its bytes do not match", async ({
  desktop, page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = fakeTeachingTerm;
  const school = fakeAssignmentSchool({
    graphAttachments: [{
      filename: "Map.png",
      fileurl: "https://moodle2.ntust.edu.tw/pluginfile.php/87/mod_assign/introattachment/0/Map.png",
      mimetype: "image/png",
    }],
  });
  schoolHandler.respond = (request, response) => {
    if (!request.url?.startsWith("/webservice/pluginfile.php/")) return school(request, response);
    response.writeHead(200, { "content-type": "image/png" }).end("<script>example</script>");
  };
  await desktop.evaluate(({ dialog, shell }) => {
    dialog.showSaveDialog = async (options) => {
      Reflect.set(dialog, "testSavePath", "defaultPath" in options ? options.defaultPath : undefined);
      return { canceled: true, filePath: "" };
    };
    shell.openPath = async () => {
      Reflect.set(shell, "testOpenedUnsafeAttachment", true);
      return "";
    };
  });
  await signInFromAssignments(page);
  await page.getByRole("button", { name: "Graph traversal", exact: true }).click();
  await page.getByRole("button", { name: "Map.png", exact: true }).click();
  await expect.poll(() => desktop.evaluate(({ dialog }) => Reflect.get(dialog, "testSavePath"))).toBe("Map.png");
  expect(await desktop.evaluate(({ shell }) => Reflect.get(shell, "testOpenedUnsafeAttachment"))).toBeUndefined();
});

test("assignments show the teaching term and school roster with formal Moodle submission status", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = fakeTeachingTerm;
  schoolHandler.respond = fakeAssignmentSchool();
  await signInFromAssignments(page);

  await showAllAssignments(page);
  const rows = page.getByRole("listitem");
  const graph = rows.filter({ hasText: "Graph traversal" });
  await expect(graph).toContainText("Algorithms");
  await expect(graph).toContainText("Not submitted yet");
  await expect(graph.locator("time")).toHaveAttribute("datetime", "2034-12-21T00:00:00.000Z");
  const group = rows.filter({ hasText: "Group network report" });
  await expect(group).toContainText("Networks");
  await expect(group.getByText("Submitted", { exact: true })).toBeVisible();
  await expect(rows).toHaveCount(2);
  await expect(page.getByText("Incomplete assignments (1)", { exact: true })).toBeVisible();
});

test("refreshing assignments after Moodle expires signs in again and uses the new token", async ({
  backendHandler, backendOrigin, schoolHandler, schoolOrigin, systemLanguages,
}, testInfo) => {
  backendHandler.respond = fakeTeachingTerm;
  schoolHandler.respond = fakeAssignmentSchool();
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await signInFromAssignments(page);
    await showAllAssignments(page);
    await expect(page.getByText("Group network report", { exact: true })).toBeVisible();

    schoolHandler.respond = fakeAssignmentSchool({
      webserviceToken: "fixture-replacement-token",
      reportTitle: "Updated group network report",
    });
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await expect(page.getByText("Updated group network report", { exact: true })).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }, testInfo, {
    systemLanguages,
    testEndpoints: { school: schoolOrigin, backend: backendOrigin },
    testKeystore: "available",
  });
});

test("Moodle expiry prompts for the school password again when the keystore is unavailable", async ({
  backendHandler, backendOrigin, schoolHandler, schoolOrigin, systemLanguages,
}, testInfo) => {
  backendHandler.respond = fakeTeachingTerm;
  schoolHandler.respond = fakeAssignmentSchool();
  await withDesktop(async (desktop) => {
    const page = await desktop.firstWindow();
    await signInFromAssignments(page);
    await showAllAssignments(page);
    await expect(page.getByText("Group network report", { exact: true })).toBeVisible();

    schoolHandler.respond = fakeAssignmentSchool({
      webserviceToken: "fixture-replacement-token",
      reportTitle: "Updated group network report",
    });
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    const prompt = page.getByRole("alert").filter({ hasText: "Session expired" });
    const signInAgain = prompt.getByRole("button", { name: "Sign in again", exact: true });
    await expect(signInAgain).toBeVisible();
    await signInAgain.click();

    const dialog = page.getByRole("dialog", { name: "Sign in to school system" });
    await expect(dialog.getByLabel("Student ID", { exact: true })).toHaveValue(fakeStudentId);
    await dialog.getByLabel("Password", { exact: true }).fill(fakePassword);
    await dialog.getByRole("button", { name: "Sign in", exact: true }).click();

    await showAllAssignments(page);
    await expect(page.getByText("Updated group network report", { exact: true })).toBeVisible();
    await expect(prompt).toHaveCount(0);
  }, testInfo, {
    systemLanguages,
    testEndpoints: { school: schoolOrigin, backend: backendOrigin },
    testKeystore: "unavailable",
  });
});

test("the incomplete count includes new assignments with unknown submission status", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = fakeTeachingTerm;
  schoolHandler.respond = fakeAssignmentSchool({ failReportStatus: true });
  await signInFromAssignments(page);

  const rows = page.getByRole("listitem");
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: "Group network report" })).toBeVisible();
  await expect(page.getByText("Incomplete assignments (2)", { exact: true })).toBeVisible();
});

test("a partial refresh shows changed assignments and keeps their last known submission status", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = fakeTeachingTerm;
  schoolHandler.respond = fakeAssignmentSchool();
  await signInFromAssignments(page);
  await showAllAssignments(page);
  const status = page.getByRole("button", { name: "Sync status" });
  const oldAge = page.getByText("2 min ago", { exact: true });
  await expect(status).toHaveAccessibleDescription("OK");
  await page.clock.setFixedTime(Date.now() + 150_000);
  await status.click();
  await expect(oldAge).toBeVisible();
  await page.keyboard.press("Escape");

  schoolHandler.respond = fakeAssignmentSchool({
    reportTitle: "Revised network report",
    failReportStatus: true,
  });
  await page.getByRole("button", { name: "Refresh", exact: true }).click();

  const report = page.getByRole("listitem").filter({ hasText: "Revised network report" });
  await expect(report.getByText("Submitted", { exact: true })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveText("Couldn't refresh");
  await expect(status).toHaveAccessibleDescription("Failed");
  await status.click();
  await expect(oldAge).toBeVisible();
});

test("assignments open from the cache while offline and update when Moodle is reachable again", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = fakeTeachingTerm;
  schoolHandler.respond = fakeAssignmentSchool({ graphIntro: "<p>Start at the root node.</p>" });
  await signInFromAssignments(page);
  await expect(page.getByRole("button", { name: "Sync status" })).toHaveAccessibleDescription("OK");
  await page.clock.setFixedTime(Date.now() + 150_000);

  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const offlineRequest = Promise.withResolvers<void>();
  const disconnect = Promise.withResolvers<void>();
  schoolHandler.respond = (request) => {
    offlineRequest.resolve();
    void disconnect.promise.then(() => request.socket.destroy());
  };

  const report = page.getByRole("listitem").filter({ hasText: "Group network report" });
  const status = page.getByRole("button", { name: "Sync status" });
  const refresh = page.getByRole("button", { name: "Refresh", exact: true });
  const oldAge = page.getByText("2 min ago", { exact: true });
  try {
    await openAssignments(page);
    await showAllAssignments(page);
    await offlineRequest.promise;
    await expect(report.getByText("Submitted", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Graph traversal", exact: true }).click();
    await expect(page.getByRole("article", { name: "Graph traversal" })).toContainText("Start at the root node.");
    await expect(refresh).toBeDisabled();
    await status.click();
    await expect(oldAge).toBeVisible();
  } finally {
    disconnect.resolve();
  }
  await expect(page.getByRole("alert")).toHaveText("Unable to connect. Please check your network connection.");
  await expect(report).toBeVisible();
  await expect(refresh).toBeEnabled();
  await expect(status).toHaveAccessibleDescription("Failed");
  await expect(oldAge).toBeVisible();
  await page.keyboard.press("Escape");

  schoolHandler.respond = fakeAssignmentSchool({ reportTitle: "Revised network report" });
  await page.clock.setFixedTime(new Date());
  await refresh.click();
  await expect(page.getByText("Revised network report", { exact: true })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(status).toHaveAccessibleDescription("OK");
  await status.click();
  await expect(page.getByText("Just now", { exact: true })).toBeVisible();
});

test("assignments combine the cached school roster and live Moodle courses during a selection outage", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = fakeTeachingTerm;
  const moodle = fakeAssignmentSchool({ networkCourseTerm: "1141" });
  schoolHandler.respond = (request, response) => {
    if (request.url === "/QueryCourse/api//courses") {
      return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify([
        { CourseNo: "CS200001", Semester: "1142", CourseName: "Networks", Node: "M1", ClassRoomNo: "TR-501" },
      ]));
    }
    return moodle(request, response);
  };
  await signInFromAssignments(page);
  await expect(page.getByText("Graph traversal", { exact: true })).toBeVisible();
  await expect(page.getByText("Group network report", { exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: "Class table", exact: true }).click();
  await expect(page.getByRole("table").getByRole("button", { name: /Networks/ })).toBeVisible();
  schoolHandler.respond = (request, response) => {
    if (request.url === "/QueryCourse/api/semestersinfo" || request.url === "/ChooseList/D01/D01") {
      return request.socket.destroy();
    }
    return moodle(request, response);
  };
  await openAssignments(page);
  await showAllAssignments(page);

  await expect(page.getByText("Graph traversal", { exact: true })).toBeVisible();
  await expect(page.getByText("Group network report", { exact: true })).toBeVisible();
  await expect(page.getByText("Old history homework", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Sync status" })).toHaveAccessibleDescription("OK");
});

test("signing out clears saved assignments and their last successful update", async ({
  page, backendHandler, schoolHandler,
}) => {
  backendHandler.respond = fakeTeachingTerm;
  const live = fakeAssignmentSchool();
  schoolHandler.respond = live;
  await signInFromAssignments(page);
  const status = page.getByRole("button", { name: "Sync status" });
  await expect(status).toHaveAccessibleDescription("OK");
  await showAllAssignments(page);
  await expect(page.getByText("Group network report", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  schoolHandler.respond = (request, response) => {
    if (request.url?.startsWith("/webservice/rest/server.php")) return request.destroy();
    return live(request, response);
  };

  await signInFromAssignments(page);
  await expect(page.getByRole("alert")).toHaveText("Unable to connect. Please check your network connection.");
  await expect(page.getByText("Group network report", { exact: true })).toHaveCount(0);
  await status.click();
  await expect(page.getByText("Never updated", { exact: true })).toBeVisible();
});
