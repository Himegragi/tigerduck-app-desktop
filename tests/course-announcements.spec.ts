import type { ElectronApplication, Page } from "@playwright/test";
import { glob, mkdir, rename, rmdir } from "node:fs/promises";
import { desktopProfilePath, withDesktop } from "./fixtures/electron";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { fakePassword, fakeStudentId } from "./fixtures/school-login";
import { signInToSchool } from "./fixtures/sign-in";
import { fakeTimetable } from "./fixtures/timetable";

test.use({ systemLanguages: ["en-US"] });

async function openNetworks(page: Page) {
  await page.getByRole("navigation").getByRole("button", { name: "Class table", exact: true }).click();
  await page.getByRole("button", { name: /^Networks/ }).first().click();
}

// A scenario can wait for the actual Moodle request, then choose when it responds.
function heldResponse() {
  const request = Promise.withResolvers<void>();
  const response = Promise.withResolvers<void>();
  return {
    requested: request.promise,
    hold() {
      request.resolve();
      return response.promise;
    },
    release: response.resolve,
  };
}

for (const check of ["links", "unread", "stale response"]) test(check + " when reading the selected course's news forum and return through both panel levels", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  const roster = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
  const moodle = fakeAssignmentSchool();
  let location = "room 102";
  let unread = 1;
  const acknowledgement = heldResponse();
  let holdView = check !== "links";
  const oldList = heldResponse();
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
      if (delayList) await oldList.hold();
      return response.end(JSON.stringify({ discussions: [
        { discussion: 14, name: "Lab location", message: `<p>Meet in <b>${location}</b>. <a href="/map">Map</a> <a href="javascript:bad()">Unsafe</a></p>`, numunread: snapshotUnread, numreplies: 0, userfullname: "Dr. Liu" },
        { discussion: 16, name: hours, message: "Fridays", numunread: 0 },
      ] }));
    }
    if (operation === "mod_forum_view_forum_discussion" && fields.get("discussionid") === "14") {
      if (holdView) await acknowledgement.hold();
      unread = 0;
      return response.end(JSON.stringify({ status: true }));
    }
    return response.writeHead(400).end();
  };
  backendHandler.respond = fakeTeachingTerm;
  try {
    await signInToSchool(page);
    await openNetworks(page);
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
      await oldList.requested;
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
      await acknowledgement.requested;
      expect(unread).toBe(1);
      holdView = false;
      acknowledgement.release();
      await expect.poll(() => unread).toBe(0);
      await entry.click();
      await lab.click();
    } else {
      await page.keyboard.press("Escape");
      await expect(lab.getByLabel("Unread")).toHaveCount(0);
      await acknowledgement.requested;
      expect(unread).toBe(1);
      holdView = false;
      acknowledgement.release();
      await expect.poll(() => unread).toBe(0);
      offline = true;
      delayList = false;
      oldList.release();
      // Wait for a subsequent offline refresh to expose the persisted snapshot.
      await expect(async () => {
        await page.keyboard.press("Control+r");
        await expect(panel.locator(".moodle-refresh-note button")).toBeVisible({ timeout: 500 });
      }).toPass({ timeout: 5000 });
      await expect(lab.getByLabel("Unread")).toHaveCount(0);
      expect((await page.evaluate(() => window.tigerDuck.getAnnouncementSummary("1142", "CS200001"))).data?.unread).toBe(0);
      await page.keyboard.press("Escape");
      await expect(entry.getByLabel("Unread")).toHaveCount(0);
      offline = false;
      unread = 1;
      await entry.click();
      // As on Mac, a list still fresh is not read again on opening, whatever its last update did.
      await page.keyboard.press("Control+r");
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
  } finally {
    acknowledgement.release();
    oldList.release();
  }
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
  await openNetworks(page);
  await expect(page.getByRole("button", { name: /Assignments.*[0-9]/ })).toBeVisible();
  const read = () => page.evaluate(() => window.tigerDuck.getCourseAnnouncements("1142", "CS200001"));
  expect((await read()).data?.[0].title).toBe("Room change");
  for (count of [undefined, "unknown", -1, 0.5]) {
    expect(await read()).toMatchObject({ error: "unavailable", data: [{ title: "Room change" }] });
  }
  count = 0;
  expect(await read()).toEqual({ data: [], snapshotAt: expect.any(String) });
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
    await openNetworks(page);
    if (fallback) {
      await page.getByRole("button", { name: /Announcements.*2/ }).click();
      await expect(page.getByRole("button", { name: /Office hours/ })).toBeVisible();
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      newerOverview = true;
      // Old enough for the reopened course to read both again, as Mac does.
      await page.clock.install();
      await page.clock.fastForward(300_000);
      await page.getByRole("button", { name: /^Networks/ }).first().click();
    }
    const entry = page.getByRole("button", { name: fallback ? /Announcements.*3/ : /Announcements.*2/ });
    await expect(entry.getByLabel("Unread")).toBeVisible();
    labUnread = 1;
    await entry.click();
    const lab = page.getByRole("button", { name: /Lab/ });
    if (fallback) await expect(page.locator(".moodle-refresh-note button")).toBeVisible();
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
    await openNetworks(page);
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
  const oldList = heldResponse();
  let recovering = false;
  let recoveryLookups = 0;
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
      if (recovering) await oldList.hold();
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
  await openNetworks(page);
  await page.getByRole("button", { name: /Announcements.*2/ }).click();
  const cachedSummary = () => page.evaluate(() => window.tigerDuck.getAnnouncementSummary("1142", "CS200001"));
  try {
    await page.getByRole("button", { name: /Lab/ }).click();
    await oldList.requested;
    await expect.poll(cachedSummary).toMatchObject({ error: "unavailable", data: { count: 3, unread: 1 } });
  } finally {
    bothLookups.resolve();
    oldList.release();
  }
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /Returned lab/ }).click();
  await expect.poll(() => viewed).toBe(true);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  const entry = page.getByRole("button", { name: /Announcements.*3/ });
  await expect(entry.getByLabel("Unread")).toBeVisible();
  // Reopening waits for the acknowledgement and its cache writes before reading. Like Mac, the list is
  // read again on returning only once it is out of date.
  await page.clock.setFixedTime(new Date(Date.now() + 360_000));
  await entry.click();
  await expect(page.locator(".moodle-refresh-note button")).toBeVisible();
  await expect(page.getByRole("button", { name: /Returned lab/ }).getByLabel("Unread")).toHaveCount(0);
  await expect.poll(cachedSummary).toMatchObject({ error: "unavailable", data: { count: 3, unread: 1 } });
});

const staleListSchedules = [
  { name: "during acknowledgement", steps: ["open lab", "deliver old list"] },
  { name: "before opening the last unread article", steps: ["deliver old list", "open lab"] },
] as const;

for (const schedule of staleListSchedules) test("superseded refresh completes " + schedule.name, async ({
    desktop, page, schoolHandler, backendHandler,
  }) => {
  const roster = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
  const moodle = fakeAssignmentSchool();
  const oldList = heldResponse();
  const view = heldResponse();
  let holdNext = false;
  let expanded = false;
  let offline = false;
  schoolHandler.respond = async (req, res) => {
    if (offline && req.url?.includes("mod_forum_get_")) return res.writeHead(503).end();
    if (req.url?.includes("mod_forum_get_forums_by_courses"))
      return res.end(JSON.stringify([{ id: 8, course: 3, type: "news", numdiscussions: expanded ? 3 : 2, unreadpostscount: 1 }]));
    if (req.url?.includes("mod_forum_get_forum_discussions")) {
      const discussions = [
        { discussion: 14, name: "Lab", message: "Lab update", numunread: 1 },
        { discussion: 16, name: "Office hours", message: "Friday", numunread: 0 },
      ];
      if (expanded) discussions.push({ discussion: 18, name: "Seminar", message: "Monday", numunread: 0 });
      if (holdNext) {
        holdNext = false;
        await oldList.hold();
      }
      return res.end(JSON.stringify({ discussions }));
    }
    if (req.url?.includes("mod_forum_view_forum_discussion")) {
      await view.hold();
      return res.end(JSON.stringify({ status: true }));
    }
    return req.url?.startsWith("/webservice/") ? moodle(req, res) : roster(req, res);
  };
  backendHandler.respond = fakeTeachingTerm;
  await signInToSchool(page);
  await openNetworks(page);
  await page.getByRole("button", { name: /Announcements.*2/ }).click();
  const lab = page.getByRole("button", { name: /Lab/ });
  await expect(lab).toBeVisible();
  // Observe completion of the real IPC handler, including any queued disk write.
  await desktop.evaluate(({ ipcMain }) => {
    const handlers = Reflect.get(ipcMain, "_invokeHandlers");
    const channel = "timetable:get-course-announcements";
    const read = handlers.get(channel);
    let completed = 0;
    handlers.set(channel, async (...args: unknown[]) => {
      const result = await read(...args);
      Reflect.set(ipcMain, "newsReadsCompleted", ++completed);
      return result;
    });
  });
  try {
    holdNext = true;
    await page.keyboard.press("Control+r");
    await oldList.requested;
    expanded = true;
    await page.clock.setFixedTime(new Date(Date.now() + 360_000));
    await page.keyboard.press("Escape");
    const entry = page.getByRole("button", { name: /Announcements.*3/ });
    await entry.click();
    await expect(page.getByRole("button", { name: /Seminar/ })).toBeVisible();
    const actions = {
      "open lab": async () => {
        await lab.click();
        await view.requested;
      },
      "deliver old list": async () => {
        oldList.release();
        await expect.poll(() => desktop.evaluate(({ ipcMain }) => Reflect.get(ipcMain, "newsReadsCompleted"))).toBe(2);
      },
    };
    for (const step of schedule.steps) await actions[step]();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(entry).toBeVisible();
    await expect(entry.getByLabel("Unread")).toHaveCount(0);
    offline = true;
    view.release();
    // Out of date again, so returning reads it.
    await page.clock.setFixedTime(new Date(Date.now() + 720_000));
    await entry.click();
    await expect(page.locator(".moodle-refresh-note button")).toBeVisible();
    const summary = await page.evaluate(() => window.tigerDuck.getAnnouncementSummary("1142", "CS200001"));
    expect(summary.data).toMatchObject({ count: 3, unread: 0 });
    await expect(page.getByRole("button", { name: /Seminar/ })).toBeVisible();
    await expect(lab.getByLabel("Unread")).toHaveCount(0);
  } finally {
    oldList.release();
    view.release();
  }
});

async function trackViewCompletion(desktop: ElectronApplication) {
  await desktop.evaluate(({ ipcMain }) => {
    const handlers = Reflect.get(ipcMain, "_invokeHandlers");
    const channel = "timetable:mark-discussion-viewed";
    const mark = handlers.get(channel);
    let completed = 0;
    handlers.set(channel, async (...args: unknown[]) => {
      const result = await mark(...args);
      Reflect.set(ipcMain, "viewsCompleted", ++completed);
      return result;
    });
  });
  return (count = 1) => expect.poll(() => desktop.evaluate(({ ipcMain }) => Reflect.get(ipcMain, "viewsCompleted"))).toBe(count);
}

// Moodle may mark the thread on receipt or just before responding. A reply
// between those events produces identical list metadata but different unread state.
const replySchedules = [
  { name: "no reply", markOnReceipt: false, newReplies: 0, offlineBeforeResponse: true, cachedUnread: 0 },
  { name: "reply before mark", markOnReceipt: false, newReplies: 1, offlineBeforeResponse: false, cachedUnread: 0 },
  { name: "reply after mark", markOnReceipt: true, newReplies: 1, offlineBeforeResponse: false, cachedUnread: 1 },
];

for (const schedule of replySchedules)
  test("an acknowledgement reconciles the refreshed list before an offline restart: " + schedule.name, async ({
  desktopOptions, schoolHandler, backendHandler,
}, info) => {
  const moodle = fakeAssignmentSchool();
  const roster = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
  const view = heldResponse();
  let refreshed = false;
  let unread = 1;
  schoolHandler.respond = async (req, res) => {
    if (req.url?.includes("mod_forum_get_forums_by_courses"))
      return res.end(JSON.stringify([{ id: 8, course: 3, type: "news", numdiscussions: refreshed ? 5 : 1, unreadpostscount: refreshed ? 3 : 1 }]));
    if (req.url?.includes("mod_forum_get_forum_discussions"))
      return res.end(JSON.stringify({ discussions: [
        { discussion: 14, name: refreshed ? "Updated lab" : "Lab", message: "Room 102", numreplies: refreshed ? schedule.newReplies : 0,
          numunread: unread },
        ...(refreshed ? [{ discussion: 16, name: "Office hours", message: "Friday", numunread: 2 }] : []),
      ] }));
    if (req.url?.includes("mod_forum_view_forum_discussion")) {
      if (schedule.markOnReceipt) unread = 0;
      await view.hold();
      if (!schedule.markOnReceipt) unread = 0;
      return res.end(JSON.stringify({ status: true }));
    }
    return req.url?.startsWith("/webservice/") ? moodle(req, res) : roster(req, res);
  };
  backendHandler.respond = fakeTeachingTerm;
  const options = { ...desktopOptions, testKeystore: "available" as const };
  let refreshedAt: string | undefined;
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await signInToSchool(page);
    await openNetworks(page);
    await page.getByRole("button", { name: /Announcements.*1/ }).click();
    const waitForView = await trackViewCompletion(desktop);
    try {
      await page.getByRole("button", { name: /Lab/ }).click();
      await view.requested;
      refreshed = true;
      unread += schedule.newReplies;
      const list = await page.evaluate(() => window.tigerDuck.getCourseAnnouncements("1142", "CS200001"));
      expect(list.data?.map(row => row.unread)).toEqual([unread, 2]);
      refreshedAt = list.snapshotAt;
      expect((await page.evaluate(() => window.tigerDuck.getAnnouncementSummary("1142", "CS200001"))).data)
        .toMatchObject({ count: 5, unread: 3 });
      if (schedule.offlineBeforeResponse) schoolHandler.respond = backendHandler.respond = req => req.destroy();
    } finally {
      view.release();
    }
    await waitForView();
    schoolHandler.respond = backendHandler.respond = req => req.destroy();
    // Reopening the panel waits for the pending acknowledgement and cache writes.
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.clock.setFixedTime(new Date(Date.now() + 360_000));
    await page.getByRole("button", { name: /Announcements.*5/ }).click();
    await expect(page.getByRole("button", { name: /Updated lab/ })).toBeVisible();
  }, info, options);
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await openNetworks(page);
    const entry = page.getByRole("button", { name: /Announcements.*5/ });
    await expect(entry.getByLabel("Unread")).toBeVisible();
    await entry.click();
    const lab = page.getByRole("button", { name: /Updated lab/ });
    await expect(lab).toBeVisible();
    await expect(lab.getByLabel("Unread")).toHaveCount(schedule.cachedUnread);
    await expect(page.getByRole("button", { name: /Office hours/ }).getByLabel("Unread")).toBeVisible();
    const cached = await page.evaluate(() => window.tigerDuck.getCourseAnnouncements("1142", "CS200001"));
    expect(cached.data?.map(row => [row.title, row.unread])).toEqual([["Updated lab", schedule.cachedUnread], ["Office hours", 2]]);
    expect(cached.snapshotAt).toBe(refreshedAt);
    expect((await page.evaluate(() => window.tigerDuck.getAnnouncementSummary("1142", "CS200001"))).data)
      .toMatchObject({ count: 5, unread: 3 });
  }, info, options);
});

for (const scenario of [
  { name: "Lab gains an unread while another unread stays unloaded", total: 5, initial: 1, remaining: 1, lateLab: true },
  { name: "Lab is the only unread of five", total: 5, initial: 1, remaining: 0 },
  { name: "a partial list preserves the unloaded unread post", total: 5, initial: 2, remaining: 1 },
  { name: "a complete list clears the last unread post", total: 2, initial: 1, remaining: 0 },
  { name: "Office hours acknowledged before Lab clears both unread posts", total: 2, initial: 2, remaining: 0, overlap: true },
  { name: "a partial refresh clears the last unread", total: 6, initial: 1, remaining: 0, refresh: true },
  { name: "a partial refresh keeps an unloaded unread", total: 6, initial: 2, remaining: 1, refresh: true },
  { name: "a partial refresh matching the overview clears the last unread", total: 6, initial: 1, remaining: 0, refresh: "overview first" },
  { name: "a partial refresh matching the overview keeps an unloaded unread", total: 6, initial: 2, remaining: 1, refresh: "overview first" },
  { name: "a reply check without a count preserves the unloaded post", total: 5, initial: 2, remaining: 1, check: "missing" },
  { name: "a reply check with an invalid count preserves the unloaded post", total: 5, initial: 2, remaining: 1, check: "invalid" },
  { name: "a reply check reporting one unread keeps the dot", total: 5, initial: 2, remaining: 1, check: "confirmed" },
  { name: "a reply check confirming zero clears the dot", total: 5, initial: 2, remaining: 0, check: "confirmed" },
  { name: "a reply check after another overview keeps one unread", total: 5, initial: 2, remaining: 1, check: "overview first" },
  { name: "a reply check after another overview clears the last unread", total: 5, initial: 2, remaining: 0, check: "overview first" },
]) test(scenario.name + " after viewing Lab and restarting offline", async ({
  desktopOptions, schoolHandler, backendHandler,
}, info) => {
  const roster = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
  const moodle = fakeAssignmentSchool();
  const view = heldResponse();
  const refreshedList = heldResponse();
  const expectedViews = scenario.overlap ? 2 : 1;
  const expectedLists = scenario.check ? 3 : scenario.refresh ? 2 : 1;
  let views = 0;
  let lists = 0;
  let acknowledged = false;
  let offline = false;
  let count = scenario.refresh ? 5 : scenario.total;
  let unread: number | string | undefined = scenario.initial;
  schoolHandler.respond = async (req, res) => {
    if (offline && req.url?.includes("mod_forum_")) return req.destroy();
    if (req.url?.includes("mod_forum_get_forums_by_courses"))
      return res.end(JSON.stringify([{ id: 8, course: 3, type: "news", numdiscussions: count, unreadpostscount: unread }]));
    if (req.url?.includes("mod_forum_get_forum_discussions")) {
      lists++;
      if (scenario.refresh && lists === 2) await refreshedList.hold();
      return res.end(JSON.stringify({ discussions: [
        { discussion: 14, name: lists === 1 ? "Lab" : "Updated lab", message: "Room 102",
          numunread: acknowledged ? 0 : 1, numreplies: scenario.check && lists > 1 ? 1 : 0 },
        { discussion: 16, name: "Office hours", message: "Friday", numunread: scenario.overlap ? 1 : 0, numreplies: 0 },
      ] }));
    }
    if (req.url?.includes("mod_forum_view_forum_discussion")) {
      views++;
      if (scenario.check || scenario.refresh || (scenario.overlap && views === 1)) await view.hold();
      acknowledged = true;
      unread = scenario.check === "missing" ? undefined : scenario.check === "invalid" ? "unknown" : scenario.remaining;
      return res.end(JSON.stringify({ status: true }));
    }
    return req.url?.startsWith("/webservice/") ? moodle(req, res) : roster(req, res);
  };
  backendHandler.respond = fakeTeachingTerm;
  const options = { ...desktopOptions, testKeystore: "available" as const };
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await signInToSchool(page);
    await openNetworks(page);
    const entry = page.getByRole("button", { name: new RegExp("Announcements.*" + count) });
    await expect(entry.getByLabel("Unread")).toBeVisible();
    if (scenario.lateLab) unread = 2;
    await entry.click();
    const waitForView = await trackViewCompletion(desktop);
    try {
      const lab = page.getByRole("button", { name: /Lab/ });
      if (scenario.refresh) {
        await expect(lab.getByLabel("Unread")).toBeVisible();
        count = scenario.total;
        if (scenario.refresh === "overview first") {
          const newer = await page.evaluate(() => window.tigerDuck.getAnnouncementSummary("1142", "CS200001"));
          expect(newer.data).toMatchObject({ count: 6, unread: scenario.initial });
        }
        await page.keyboard.press("Control+r");
        await refreshedList.requested;
      }
      await lab.click();
      if (scenario.refresh) {
        await view.requested;
        refreshedList.release();
        // The overview may already match. Wait for the new rows to reach the saved list.
        await expect.poll(() => page.evaluate(() => window.tigerDuck.getSavedMoodlePage("news", "1142", "CS200001")))
          .toMatchObject({ data: [{ title: "Updated lab", unread: 1, replies: 0 }, { title: "Office hours", unread: 0 }] });
        await expect.poll(() => page.evaluate(() => window.tigerDuck.getSavedMoodlePage("news-count", "1142", "CS200001")))
          .toMatchObject({ data: { count: 6, unread: scenario.initial } });
        offline = true;
      }
      if (scenario.overlap) {
        await view.requested;
        await page.keyboard.press("Escape");
        const office = page.getByRole("button", { name: /Office hours/ });
        await expect(office.getByLabel("Unread")).toBeVisible();
        await office.click();
        await waitForView();
        expect(await page.evaluate(() => window.tigerDuck.getSavedMoodlePage("news-count", "1142", "CS200001")))
          .toMatchObject({ data: { count: 2, unread: 1 } });
      }
      if (scenario.check) {
        await view.requested;
        if (scenario.check === "overview first") {
          const later = await page.evaluate(() => window.tigerDuck.getAnnouncementSummary("1142", "CS200001"));
          expect(later.data).toMatchObject({ count: 5, unread: 2 });
        }
        // The list gains a reply before Moodle acknowledges the view.
        const newer = await page.evaluate(() => window.tigerDuck.getCourseAnnouncements("1142", "CS200001"));
        expect(newer.data?.[0]).toMatchObject({ title: "Updated lab", replies: 1, unread: 1 });
      }
    } finally {
      refreshedList.release();
      view.release();
    }
    await waitForView(expectedViews);
    expect(views).toBe(expectedViews);
    expect(lists).toBe(expectedLists);
    if (scenario.refresh === "overview first")
      expect.soft(await page.evaluate(() => window.tigerDuck.getSavedMoodlePage("news-count", "1142", "CS200001")))
        .toMatchObject({ data: { count: 6, unread: scenario.remaining } });
    offline = true;
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: /Office hours/ })).toBeVisible();
    await page.keyboard.press("Escape");
    const returned = page.getByRole("button", { name: /Announcements.*[0-9]/ });
    await expect(returned).toBeVisible();
    expect.soft(await returned.innerText()).toContain(String(scenario.total));
    await expect.soft(returned.getByLabel("Unread")).toHaveCount(scenario.remaining);
  }, info, options);
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await openNetworks(page);
    const entry = page.getByRole("button", { name: /Announcements.*[0-9]/ });
    await expect(entry).toBeVisible();
    const saved = await page.evaluate(() => window.tigerDuck.getAnnouncementSummary("1142", "CS200001"));
    expect.soft(saved.data?.count).toBe(scenario.total);
    expect.soft(saved.data?.unread).toBe(scenario.remaining);
    expect.soft(await entry.innerText()).toContain(String(scenario.total));
    expect.soft(await entry.getByLabel("Unread").count()).toBe(scenario.remaining);
    await entry.click();
    for (const name of [scenario.check || scenario.refresh ? /Updated lab/ : /Lab/, /Office hours/]) {
      const row = page.getByRole("button", { name });
      await expect(row).toBeVisible();
      await expect(row.getByLabel("Unread")).toHaveCount(0);
    }
    await page.keyboard.press("Escape");
    offline = false;
    for (const total of [6, 7]) {
      await page.keyboard.press("Escape");
      count = total;
      unread = total === 6 ? 0 : 1;
      await page.clock.setFixedTime(new Date(Date.now() + 360_000));
      await page.getByRole("button", { name: /^Networks/ }).first().click();
      const refreshed = page.getByRole("button", { name: new RegExp("Announcements.*" + total) });
      await expect(refreshed).toBeVisible();
      await expect(refreshed.getByLabel("Unread")).toHaveCount(unread);
      expect(views).toBe(expectedViews);
      expect(lists).toBe(expectedLists);
    }
  }, info, options);
});

for (const scenario of [
  { name: "an unread reply in Lab first seen by the overview check survives", labUnread: 1, remaining: 1, newLabReply: true },
  { name: "a Lab reply and an unloaded unread post both survive", labUnread: 1, remaining: 2, newLabReply: true },
  { name: "a Lab reply and unread Office hours both survive", labUnread: 1, remaining: 2, newLabReply: true, officeUnread: 1 },
  { name: "a later list reconciles a Lab reply read by the pending view", labUnread: 1, remaining: 1, laterList: true },
  { name: "a later list and zero unread clear both the Lab row and the course dot", labUnread: 1, remaining: 0, laterList: true },
  { name: "a missing count leaves an unloaded post unread", labUnread: 1, remaining: 1, laterList: true, countError: "missing" },
  { name: "an invalid count leaves an unloaded post unread", labUnread: 1, remaining: 1, laterList: true, countError: "invalid" },
  { name: "a reply on Office hours after a zero count survives", labUnread: 1, remaining: 1, laterList: true, lateReply: true },
  { name: "reading the last unread announcement clears the dot", labUnread: 1, remaining: 0 },
  { name: "a view already counted by Moodle preserves the dot for an unloaded announcement", labUnread: 0, remaining: 1 },
  { name: "a new unread reply outside the refreshed list keeps the dot", labUnread: 1, remaining: 1, markedAfterList: true },
  { name: "another unread post during the check keeps the dot", labUnread: 1, remaining: 1, otherUnread: true },
  { name: "two failed checks preserve the latest unread overview", labUnread: 1, remaining: 1, failedChecks: true },
  { name: "missing and invalid counts during a pending view preserve the dot", labUnread: 1, remaining: 1, unknownCounts: true },
]) test(scenario.name + " after an offline restart with a newer overview", async ({
  desktopOptions, schoolHandler, backendHandler,
}, info) => {
  const moodle = fakeAssignmentSchool();
  const roster = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
  const view = heldResponse();
  let views = 0;
  let listReads = 0;
  let failCheck = false;
  let unknownCount: "missing" | "invalid" | undefined;
  let seminar = false;
  let labReplies = 0;
  let acknowledged = false;
  let offline = false;
  let count = 1;
  let unread = 1;
  let labUnread = 1;
  schoolHandler.respond = async (req, res) => {
    if (offline && req.url?.includes("mod_forum_")) return req.destroy();
    if (req.url?.includes("mod_forum_get_forums_by_courses")) {
      const countError = acknowledged ? scenario.countError : unknownCount;
      const report = countError
        ? countError === "missing" ? undefined : "unknown"
        : acknowledged && scenario.lateReply ? 0 : unread;
      return res.end(JSON.stringify([{ id: 8, course: 3, type: "news", numdiscussions: count, unreadpostscount: report }]));
    }
    if (req.url?.includes("mod_forum_get_forum_discussions")) {
      listReads++;
      if (failCheck) return res.writeHead(503).end();
      return res.end(JSON.stringify({ discussions: [
        { discussion: 14, name: count === 1 ? "Lab" : "Updated lab", message: "Room 102", numunread: labUnread, numreplies: labReplies },
        ...(count > 1 ? [{
          discussion: 16, name: "Office hours", message: "Friday",
          numunread: scenario.lateReply && acknowledged ? 1 : scenario.officeUnread ?? 0,
          numreplies: scenario.lateReply && acknowledged ? 1 : 0,
        }] : []),
        ...(seminar ? [{ discussion: 18, name: "Seminar", message: "Monday", numunread: 1 }] : []),
      ] }));
    }
    if (req.url?.includes("mod_forum_view_forum_discussion")) {
      views++;
      await view.hold();
      acknowledged = true;
      if (!scenario.newLabReply) labUnread = 0;
      unread = scenario.remaining;
      return res.end(JSON.stringify({ status: true }));
    }
    return req.url?.startsWith("/webservice/") ? moodle(req, res) : roster(req, res);
  };
  backendHandler.respond = fakeTeachingTerm;
  const options = { ...desktopOptions, testKeystore: "available" as const };
  const overview = (page: Page) => page.evaluate(() => window.tigerDuck.getAnnouncementSummary("1142", "CS200001"));
  let overviewAt: string | undefined;
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await signInToSchool(page);
    await openNetworks(page);
    const entry = page.getByRole("button", { name: /Announcements.*1/ });
    await expect(entry.getByLabel("Unread")).toBeVisible();
    await entry.click();
    const waitForView = await trackViewCompletion(desktop);
    try {
      await page.getByRole("button", { name: /Lab/ }).click();
      await view.requested;
      count = 5;
      labUnread = scenario.labUnread;
      const list = await page.evaluate(() => window.tigerDuck.getCourseAnnouncements("1142", "CS200001"));
      expect(list.data?.map(row => row.unread)).toEqual([scenario.labUnread, scenario.officeUnread ?? 0]);
      if (scenario.markedAfterList) {
        // Moodle processed the view, then an unloaded discussion got a reply.
        labUnread = 0;
      }
      if (scenario.newLabReply) {
        // Moodle has already marked the root, and a reply arrives before the overview.
        labReplies = 1;
        labUnread = 1;
        unread = scenario.remaining;
      }
      if (scenario.laterList) labReplies = 1;
      expect(listReads).toBe(2);
      if (scenario.otherUnread) seminar = true;
      const latest = await overview(page);
      expect(latest.data).toMatchObject({ count: 5, unread });
      overviewAt = latest.snapshotAt;
      expect.soft(listReads).toBe(scenario.labUnread === 1 ? 3 : 2);
      if (scenario.unknownCounts) {
        // The saved badge is useful for display, but cannot confirm that Lab
        // is still the only unread discussion while the view is pending.
        for (unknownCount of ["missing", "invalid"] as const) {
          const retry = await overview(page);
          expect(retry.error).toBeUndefined();
          expect.soft(retry.data?.unread, unknownCount).toBe(1);
          expect.soft(listReads, unknownCount).toBe(3);
          expect(retry.snapshotAt).not.toBe(overviewAt);
          overviewAt = retry.snapshotAt;
        }
        unknownCount = undefined;
      }
      if (scenario.failedChecks) {
        // The earlier positive check cannot authorize a later, unverified overview.
        failCheck = true;
        for (const expectedReads of [4, 5]) {
          const retry = await overview(page);
          expect(retry.error).toBeUndefined();
          expect(retry.data).toMatchObject({ count: 5, unread: 1 });
          expect(listReads).toBe(expectedReads);
          overviewAt = retry.snapshotAt;
        }
        failCheck = false;
      }
      if (scenario.laterList) {
        // This list supersedes the one used by the check. After marking Lab
        // read, Moodle may still count another unread post outside this list.
        const newer = await page.evaluate(() => window.tigerDuck.getCourseAnnouncements("1142", "CS200001"));
        expect(newer.data?.[0]).toMatchObject({ replies: 1, unread: 1 });
      } else {
        offline = true;
      }
    } finally {
      view.release();
    }
    await waitForView();
    offline = true;
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.clock.setFixedTime(new Date(Date.now() + 360_000));
    await page.getByRole("button", { name: /Announcements.*5/ }).click();
    await expect(page.getByRole("button", { name: /Updated lab/ })).toBeVisible();
  }, info, options);
  await withDesktop(async desktop => {
    const page = await desktop.firstWindow();
    await openNetworks(page);
    const entry = page.getByRole("button", { name: /Announcements.*5/ });
    await entry.click();
    const expectedRows = [
      [/Updated lab/, scenario.newLabReply ? 1 : 0],
      [/Office hours/, scenario.lateReply ? 1 : scenario.officeUnread ?? 0],
    ] as const;
    for (const [name, expected] of expectedRows) {
      const row = page.getByRole("button", { name });
      await expect(row).toBeVisible();
      await expect.soft(row.getByLabel("Unread")).toHaveCount(expected);
    }
    await page.keyboard.press("Escape");
    await expect(entry).toBeVisible();
    await expect(entry.getByLabel("Unread")).toHaveCount(scenario.remaining > 0 ? 1 : 0);
    expect(await overview(page)).toMatchObject({ snapshotAt: overviewAt, data: { count: 5, unread: scenario.remaining } });

    offline = false;
    acknowledged = false;
    for (const total of [6, 7]) {
      await page.keyboard.press("Escape");
      count = total;
      unread = total === 6 ? 0 : 1;
      await page.clock.setFixedTime(new Date(Date.now() + 360_000));
      await page.getByRole("button", { name: /^Networks/ }).first().click();
      const refreshed = page.getByRole("button", { name: new RegExp("Announcements.*" + total) });
      await expect(refreshed).toBeVisible();
      await expect(refreshed.getByLabel("Unread")).toHaveCount(unread);
      expect(views).toBe(1);
      expect(listReads).toBe(scenario.failedChecks || scenario.laterList ? 5 : scenario.labUnread === 1 ? 3 : 2);
    }
  }, info, options);
});

for (const action of ["sign-out", "clearing Moodle data"]) test(action + " prevents another announcement cache read", async ({
  desktop, page, schoolHandler, backendHandler,
}) => {
  const roster = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
  const moodle = fakeAssignmentSchool();
  const refresh = heldResponse();
  let missing = false;
  schoolHandler.respond = async (req, res) => {
    if (req.url?.includes("mod_forum_get_forums_by_courses")) {
      if (missing && action === "clearing Moodle data") {
        await refresh.hold();
        return res.writeHead(503).end();
      }
      return res.end(JSON.stringify([{ id: 8, course: 3, type: "news", numdiscussions: 5,
        unreadpostscount: missing ? undefined : 1 }]));
    }
    return req.url?.startsWith("/webservice/") ? moodle(req, res) : roster(req, res);
  };
  backendHandler.respond = fakeTeachingTerm;
  await expect(await signInToSchool(page)).toHaveCount(0);
  expect(await page.evaluate(() => window.tigerDuck.refreshAssignments())).toHaveProperty("snapshot");
  const overview = () => page.evaluate(() => window.tigerDuck.getAnnouncementSummary("1142", "CS200001"));
  expect((await overview()).data).toMatchObject({ count: 5, unread: 1 });
  const disk = await desktop.evaluateHandle(() => {
    const fs = process.getBuiltinModule("node:fs/promises") as typeof import("node:fs/promises");
    const gate = Promise.withResolvers<void>();
    const original = fs.readFile;
    const state = { reads: 0, release: gate.resolve, restore: () => { fs.readFile = original; } };
    fs.readFile = new Proxy(original, {
      async apply(read, self, args) {
        if (String(args[0]).replaceAll("\\", "/").includes("/news-count/")) {
          state.reads++;
          await gate.promise;
        }
        return Reflect.apply(read, self, args);
      },
    });
    return state;
  });
  missing = true;
  const pending = overview();
  try {
    if (action === "sign-out") {
      // Hold the previous count until sign-out has invalidated the session.
      await expect.poll(() => disk.evaluate(state => state.reads)).toBe(1);
      const leaving = page.evaluate(() => window.tigerDuck.signOut());
      await expect.poll(() => page.evaluate(() => window.tigerDuck.getSchoolStudentId())).toBeNull();
      await disk.evaluate(state => state.release());
      await leaving;
      expect(await pending).toEqual({ error: "session-expired" });
      expect(await disk.evaluate(state => state.reads)).toBe(1);
    } else {
      // The same session can still be active when an old request fails.
      await refresh.requested;
      await page.evaluate(() => window.tigerDuck.clearMoodleCache());
      await disk.evaluate(state => state.release());
      refresh.release();
      expect(await pending).toEqual({ error: "unavailable" });
      expect(await disk.evaluate(state => state.reads)).toBe(0);
    }
  } finally {
    refresh.release();
    await disk.evaluate(state => { state.release(); state.restore(); });
  }
});

test("switching accounts discards an in-flight announcement check and acknowledgement", async ({
  page, schoolHandler, backendHandler,
}) => {
  const other = "FIXTURE-OTHER";
  const roster = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001", studentIds: [fakeStudentId, other] });
  const moodle = fakeAssignmentSchool();
  const view = heldResponse();
  const check = heldResponse();
  let views = 0;
  let checking = false;
  let switched = false;
  schoolHandler.respond = async (req, res) => {
    if (req.url?.includes("mod_forum_get_forums_by_courses"))
      return res.end(JSON.stringify([{ id: 8, course: 3, type: "news", numdiscussions: switched ? 7 : 5, unreadpostscount: 1 }]));
    if (req.url?.includes("mod_forum_get_forum_discussions")) {
      const name = switched ? "New student" : "Lab";
      if (checking) await check.hold();
      return res.end(JSON.stringify({ discussions: [{ discussion: 14, name, message: "Room 102", numunread: 1, numreplies: 0 }] }));
    }
    if (req.url?.includes("mod_forum_view_forum_discussion")) {
      views++;
      await view.hold();
      return res.end(JSON.stringify({ status: true }));
    }
    return req.url?.startsWith("/webservice/") ? moodle(req, res) : roster(req, res);
  };
  backendHandler.respond = fakeTeachingTerm;
  await expect(await signInToSchool(page)).toHaveCount(0);
  const list = () => page.evaluate(() => window.tigerDuck.getCourseAnnouncements("1142", "CS200001"));
  const overview = () => page.evaluate(() => window.tigerDuck.getAnnouncementSummary("1142", "CS200001"));
  // The assignment refresh establishes the Moodle course IDs for each account.
  const loadCourses = () => page.evaluate(() => window.tigerDuck.refreshAssignments());
  expect(await loadCourses()).toHaveProperty("snapshot");
  const opened = await list();
  expect(opened.data?.[0].title).toBe("Lab");
  const mark = page.evaluate(at => window.tigerDuck.markDiscussionViewed(14, "1142", "CS200001", at, true), opened.snapshotAt!);
  try {
    await view.requested;
    expect((await list()).data?.[0].unread).toBe(1);
    checking = true;
    const previous = overview();
    expect(await Promise.race([check.requested.then(() => "checking"), previous])).toBe("checking");
    checking = false;
    switched = true;
    expect(await page.evaluate(([id, password]) => window.tigerDuck.signInToSchool(id, password, false),
      [other, fakePassword])).toMatchObject({ ok: true, studentId: other });
    expect(await loadCourses()).toHaveProperty("snapshot");
    expect((await list()).data?.[0].title).toBe("New student");
    expect((await overview()).data).toMatchObject({ count: 7, unread: 1 });
    check.release();
    expect(await previous).toEqual({ error: "session-expired" });
    view.release();
    await mark;
    expect(await page.evaluate(() => window.tigerDuck.getSavedMoodlePage("news-count", "1142", "CS200001")))
      .toMatchObject({ data: { count: 7, unread: 1 } });
    expect(await page.evaluate(() => window.tigerDuck.getSavedMoodlePage("news", "1142", "CS200001")))
      .toMatchObject({ data: [{ title: "New student", unread: 1 }] });
    expect(views).toBe(1);
  } finally {
    check.release();
    view.release();
  }
});

test("opening an announcement reaches Moodle when the list cache cannot be read", async ({
  page, schoolHandler, backendHandler,
}, info) => {
  const roster = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001" });
  const moodle = fakeAssignmentSchool();
  let viewed = false;
  schoolHandler.respond = (req, res) => {
    if (req.url?.includes("mod_forum_get_forums_by_courses"))
      return res.end(JSON.stringify([{ id: 8, course: 3, type: "news", numdiscussions: 1, unreadpostscount: 1 }]));
    if (req.url?.includes("mod_forum_get_forum_discussions"))
      return res.end(JSON.stringify({ discussions: [{ discussion: 14, name: "Lab", message: "Room 102", numunread: 1 }] }));
    if (req.url?.includes("mod_forum_view_forum_discussion")) {
      viewed = true;
      return res.end(JSON.stringify({ status: true }));
    }
    return req.url?.startsWith("/webservice/") ? moodle(req, res) : roster(req, res);
  };
  backendHandler.respond = fakeTeachingTerm;
  await signInToSchool(page);
  await openNetworks(page);
  await page.getByRole("button", { name: /Announcements.*1/ }).click();
  const lab = page.getByRole("button", { name: /Lab/ });
  await expect(lab).toBeVisible();
  const files = [];
  for await (const file of glob("feature-cache/personal/moodle/*/news/*.json", { cwd: desktopProfilePath(info) })) files.push(file);
  expect(files).toHaveLength(1);
  const file = desktopProfilePath(info, files[0]);
  await rename(file, file + ".saved");
  await mkdir(file);
  try {
    await lab.click();
    await expect.poll(() => viewed).toBe(true);
  } finally {
    await rmdir(file);
    await rename(file + ".saved", file);
  }
});
