import { withDesktop } from "./fixtures/electron";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { signInToSchool } from "./fixtures/sign-in";
import { fakeTimetable } from "./fixtures/timetable";

test.use({ systemLanguages: ["en-US"] });

for (const check of ["links", "unread", "stale response"]) test(check + " when reading the selected course's news forum and return through both panel levels", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  const roster = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
  const moodle = fakeAssignmentSchool();
  let location = "room 102";
  let unread = 1;
  let acknowledge: (() => void) | undefined;
  let holdView = check !== "links";
  let releaseList: (() => void) | undefined;
  let delayList = false;
  let offline = false;
  let hours = "Office hours";
  schoolHandler.respond = async (request, response) => {
    const operation = new URL(request.url!, "http://localhost").searchParams.get("wsfunction");
    if (!operation?.startsWith("mod_forum_")) {
      return request.url?.startsWith("/webservice/") ? moodle(request, response) : roster(request, response);
    }
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const fields = new URLSearchParams(Buffer.concat(chunks).toString());
    if (offline) return response.writeHead(503).end();
    if (operation === "mod_forum_get_forums_by_courses" && fields.get("courseids[0]") === "3") {
      return response.end(JSON.stringify([
        { id: 5, course: 3, type: "general", numdiscussions: 9, unreadpostscount: 0 },
        { id: 8, course: 3, type: "news", numdiscussions: 2, unreadpostscount: unread },
      ]));
    }
    if (operation === "mod_forum_get_forum_discussions" && fields.get("forumid") === "8") {
      const snapshotUnread = unread;
      if (delayList) await new Promise<void>(resolve => { releaseList = resolve; });
      return response.end(JSON.stringify({ discussions: [
        { discussion: 14, name: "Lab location", message: `<p>Meet in <b>${location}</b>. <a href="/map">Map</a> <a href="javascript:bad()">Unsafe</a></p>`, numunread: snapshotUnread, userfullname: "Dr. Liu" },
        { discussion: 16, name: hours, message: "Fridays", numunread: 0 },
      ] }));
    }
    if (operation === "mod_forum_view_forum_discussion" && fields.get("discussionid") === "14") {
      if (holdView) await new Promise<void>(resolve => { acknowledge = resolve; });
      unread = 0;
      return response.end(JSON.stringify({ status: true }));
    }
    return response.writeHead(400).end();
  };
  backendHandler.respond = fakeTeachingTerm;
  await signInToSchool(page);
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  const panel = page.getByRole("dialog");
  const entry = panel.getByRole("button", { name: /Announcements.*2/ });
  await expect(entry.getByLabel("Unread", { exact: true })).toBeVisible();
  await entry.click();
  await expect(panel.getByRole("button", { name: /Office hours/ })).toBeVisible();
  hours = "New office hours";
  await page.keyboard.press("Control+r");
  await expect(panel.getByRole("button", { name: /New office hours/ })).toBeVisible();
  const lab = panel.getByRole("button", { name: /Lab location/ });
  if (check === "stale response") {
    delayList = true;
    await page.keyboard.press("Control+r");
    await expect.poll(() => !!releaseList).toBe(true);
  }
  await lab.click();
  await expect(panel.getByRole("article")).toContainText("Meet in room 102.");
  if (check === "links") {
    await desktop.evaluate(({ shell }) => { shell.openExternal = async url => { Reflect.set(shell, "openedMap", url); }; });
    await panel.getByRole("link", { name: "Map" }).click({ timeout: 3000 });
    expect(await desktop.evaluate(({ shell }) => Reflect.get(shell, "openedMap"))).toBe("https://moodle2.ntust.edu.tw/map");
    await expect(panel.getByRole("link", { name: "Unsafe" })).toHaveCount(0);
  } else if (check === "unread") {
    await page.keyboard.press("Escape");
    await expect(lab.getByLabel("Unread")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(entry.getByLabel("Unread")).toHaveCount(0);
    await expect.poll(() => !!acknowledge).toBe(true);
    holdView = false;
    acknowledge!();
    await expect.poll(() => unread).toBe(0);
    await entry.click();
    await lab.click();
  } else {
    await page.keyboard.press("Escape");
    await expect(lab.getByLabel("Unread")).toHaveCount(0);
    holdView = false;
    await expect.poll(() => !!acknowledge).toBe(true);
    acknowledge!();
    await expect.poll(() => unread).toBe(0);
    offline = true;
    delayList = false;
    releaseList!();
    // Wait for a subsequent offline refresh to expose the persisted snapshot.
    await expect(async () => {
      await page.keyboard.press("Control+r");
      await expect(panel.getByRole("alert")).toBeVisible({ timeout: 500 });
    }).toPass({ timeout: 5000 });
    await expect(lab.getByLabel("Unread")).toHaveCount(0);
    expect((await page.evaluate(() => window.tigerDuck.getAnnouncementSummary("1142", "CS200001"))).data?.unread).toBe(0);
    await page.keyboard.press("Escape");
    await expect(entry.getByLabel("Unread")).toHaveCount(0);
    offline = false;
    unread = 1;
    await entry.click();
    await expect(lab.getByLabel("Unread")).toBeVisible();
    await lab.click();
  }
  location = "room 208";
  await page.keyboard.press("Control+r");
  await expect(panel.getByRole("article")).toContainText("Meet in room 208.");
  await panel.getByRole("button", { name: "Back" }).click();
  await expect(lab).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(entry).toBeFocused();
  await entry.click();
  await lab.click();
  await page.keyboard.press("Escape");
  await expect(lab).toBeFocused();
  await panel.getByRole("button", { name: "Back" }).click();
  await expect(entry).toBeFocused();
});

test("a damaged news count preserves the last announcements until Moodle confirms zero", async ({
  page, schoolHandler, backendHandler,
}) => {
  const moodle = fakeAssignmentSchool();
  const roster = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
  let count: unknown = 1;
  schoolHandler.respond = (req, res) => {
    if (req.url?.includes("mod_forum_get_forums_by_courses"))
      return res.end(JSON.stringify([{ id: 8, course: 3, type: "news", numdiscussions: count }]));
    if (req.url?.includes("mod_forum_get_forum_discussions"))
      return res.end(JSON.stringify({ discussions: [{ discussion: 7, name: "Room change", message: "Lab 2" }] }));
    return req.url?.startsWith("/webservice/") ? moodle(req, res) : roster(req, res);
  };
  backendHandler.respond = fakeTeachingTerm;
  await signInToSchool(page);
  await page.getByRole("navigation").getByRole("button", { name: "Class table" }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  await expect(page.getByRole("button", { name: /Assignments.*[0-9]/ })).toBeVisible();
  const read = () => page.evaluate(() => window.tigerDuck.getCourseAnnouncements("1142", "CS200001"));
  expect((await read()).data?.[0].title).toBe("Room change");
  for (count of [undefined, "unknown", -1, 0.5]) {
    expect(await read()).toMatchObject({ error: "unavailable", data: [{ title: "Room change" }] });
  }
  count = 0;
  expect(await read()).toEqual({ data: [] });
});

for (const fallback of [false, true]) test(
  (fallback ? "a cached list" : "a fresh list") + " preserves another unread discussion after an offline restart", async ({
  desktopOptions, schoolHandler, backendHandler,
}, info) => {
  const moodle = fakeAssignmentSchool();
  const roster = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
  let labUnread = 0;
  let newerOverview = false;
  let viewed = false;
  schoolHandler.respond = (req, res) => {
    if (req.url?.includes("mod_forum_get_forums_by_courses"))
      return res.end(JSON.stringify([{ id: 8, course: 3, type: "news", numdiscussions: newerOverview ? 3 : 2, unreadpostscount: newerOverview ? 1 : labUnread + Number(!fallback) }]));
    if (newerOverview && req.url?.includes("mod_forum_get_forum_discussions")) return res.writeHead(503).end();
    if (req.url?.includes("mod_forum_get_forum_discussions"))
      return res.end(JSON.stringify({ discussions: [
        { discussion: 14, name: "Lab", message: "Lab update", numunread: labUnread },
        { discussion: 16, name: "Office hours", message: "Friday", numunread: Number(!fallback) },
      ] }));
    if (req.url?.includes("mod_forum_view_forum_discussion")) {
      viewed = true;
      return res.end(JSON.stringify({ status: true }));
    }
    return req.url?.startsWith("/webservice/") ? moodle(req, res) : roster(req, res);
  };
  backendHandler.respond = fakeTeachingTerm;
  const options = { ...desktopOptions, testKeystore: "available" as const };
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await signInToSchool(page);
    await page.getByRole("navigation").getByRole("button", { name: "Class table" }).click();
    await page.getByRole("button", { name: /^Networks/ }).first().click();
    if (fallback) {
      await page.getByRole("button", { name: /Announcements.*2/ }).click();
      await expect(page.getByRole("button", { name: /Office hours/ })).toBeVisible();
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      newerOverview = true;
      await page.getByRole("button", { name: /^Networks/ }).first().click();
    }
    const entry = page.getByRole("button", { name: fallback ? /Announcements.*3/ : /Announcements.*2/ });
    await expect(entry.getByLabel("Unread")).toBeVisible();
    labUnread = 1;
    await entry.click();
    const lab = page.getByRole("button", { name: /Lab/ });
    if (fallback) await expect(page.getByRole("dialog").getByRole("alert")).toBeVisible();
    else await expect(lab.getByLabel("Unread")).toBeVisible();
    await lab.click();
    await expect.poll(() => viewed).toBe(true);
    schoolHandler.respond = backendHandler.respond = req => req.destroy();
    await page.keyboard.press("Escape");
    await expect(lab.getByLabel("Unread")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(entry.getByLabel("Unread")).toBeVisible();
  }, info, options);
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await page.getByRole("navigation").getByRole("button", { name: "Class table" }).click();
    await page.getByRole("button", { name: /^Networks/ }).first().click();
    const entry = page.getByRole("button", { name: fallback ? /Announcements.*3/ : /Announcements.*2/ });
    await expect(entry.getByLabel("Unread")).toBeVisible();
    await entry.click();
    await expect(page.getByRole("button", { name: /Office hours/ }).getByLabel("Unread")).toHaveCount(Number(!fallback));
    const lab = page.getByRole("button", { name: /Lab/ });
    await expect(lab).toBeVisible();
    await expect(lab.getByLabel("Unread")).toHaveCount(0);
  }, info, options);
});

test("a held two-discussion list preserves the newer three-discussion overview", async ({
  page, schoolHandler, backendHandler,
}) => {
  const moodle = fakeAssignmentSchool();
  const roster = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
  const bothLookups = Promise.withResolvers<void>();
  const releaseList = Promise.withResolvers<void>();
  let recovering = false;
  let recoveryLookups = 0;
  let listHeld = false;
  let viewed = false;
  schoolHandler.respond = async (req, res) => {
    if (req.url?.includes("mod_forum_get_forums_by_courses")) {
      // Both recovery requests look up the same news forum. Subsequent
      // summary reads fall back to disk so they can observe the accepted count.
      if (recovering) {
        if (++recoveryLookups > 2) return res.writeHead(503).end();
        if (recoveryLookups === 2) bothLookups.resolve();
        await bothLookups.promise;
      }
      return res.end(JSON.stringify([{ id: 8, course: 3, type: "news",
        numdiscussions: recovering ? 3 : 2, unreadpostscount: 1 }]));
    }
    if (req.url?.includes("mod_forum_get_forum_discussions")) {
      if (recovering) {
        listHeld = true;
        await releaseList.promise;
      }
      return res.end(JSON.stringify({ discussions: [
        { discussion: 14, name: recovering ? "Returned lab" : "Lab", message: "Lab update", numunread: 1 },
        { discussion: 16, name: "Office hours", message: "Friday", numunread: 0 },
      ] }));
    }
    if (req.url?.includes("mod_forum_view_forum_discussion")) {
      if (!recovering) {
        recovering = true;
        return res.writeHead(503).end();
      }
      viewed = true;
      return res.end(JSON.stringify({ status: true }));
    }
    return req.url?.startsWith("/webservice/") ? moodle(req, res) : roster(req, res);
  };

  backendHandler.respond = fakeTeachingTerm;
  await signInToSchool(page);
  await page.getByRole("navigation").getByRole("button", { name: "Class table" }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
  await page.getByRole("button", { name: /Announcements.*2/ }).click();
  const cachedSummary = () => page.evaluate(() => window.tigerDuck.getAnnouncementSummary("1142", "CS200001"));
  try {
    await page.getByRole("button", { name: /Lab/ }).click();
    await expect.poll(() => listHeld && recoveryLookups >= 2).toBe(true);
    await expect.poll(cachedSummary).toMatchObject({ error: "unavailable", data: { count: 3, unread: 1 } });
  } finally {
    bothLookups.resolve();
    releaseList.resolve();
  }
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /Returned lab/ }).click();
  await expect.poll(() => viewed).toBe(true);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  const entry = page.getByRole("button", { name: /Announcements.*3/ });
  await expect(entry.getByLabel("Unread")).toBeVisible();
  // Reopening waits for the acknowledgement and its cache writes before reading.
  await entry.click();
  await expect(page.getByRole("dialog").getByRole("alert")).toBeVisible();
  await expect(page.getByRole("button", { name: /Returned lab/ }).getByLabel("Unread")).toHaveCount(0);
  await expect.poll(cachedSummary).toMatchObject({ error: "unavailable", data: { count: 3, unread: 1 } });
});
