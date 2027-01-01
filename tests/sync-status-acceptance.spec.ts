import type { Locator, Page } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { assignmentRow } from "./fixtures/home-assignments";
import { fakeAssignmentSchool, fakeTeachingTerm } from "./fixtures/moodle-assignments";
import { expect, test } from "./fixtures/network";
import { fakeSchoolLogin } from "./fixtures/school-login";
import { signInToSchool, skipStartupLogin } from "./fixtures/sign-in";
import { fakeEmptyTigerSync } from "./fixtures/tigersync";

const output = process.env.TIGERDUCK_SYNC_EVIDENCE;
// Capture the same scenarios on the pinned pre-change build with only this spec applied.
const before = Boolean(output && process.env.TIGERDUCK_SYNC_EVIDENCE_BEFORE === "1");
const syncLabel = "Sync status";
const statusButton = (page: Page) => page.getByRole("button", { name: syncLabel, exact: true });
const statusProgress = (page: Page) => page.getByRole("status", { name: syncLabel, exact: true });
const refreshButton = (page: Page) => page.getByRole("button", { name: "Refresh", exact: true });

test.use({ systemLanguages: ["en-US"] });

async function capture(page: Page, name: string, controls: Record<string, Locator> = {}) {
  if (!output) return;
  await mkdir(output, { recursive: true });
  await page.screenshot({ path: join(output, `${name}.png`), animations: "disabled" });
  const button = statusButton(page);
  const progress = statusProgress(page);
  await writeFile(join(output, `${name}.json`), JSON.stringify({
    status: await Promise.all((await button.or(progress).all()).map(async indicator => ({
      accessibility: await indicator.ariaSnapshot(),
      description: await indicator.getAttribute("aria-description"),
      animation: await indicator.evaluate(element => {
        const mark = element.querySelector("svg");
        return mark ? getComputedStyle(mark).animationName : null;
      }),
    }))),
    focus: await page.locator(":focus").ariaSnapshot({ timeout: 1000 }).catch(() => null),
    refresh: await refreshButton(page).boundingBox(),
    controls: Object.fromEntries(await Promise.all(Object.entries(controls).map(async ([label, control]) => [
      label, await control.boundingBox(),
    ]))),
  }, null, 2) + "\n");
}

async function expectQuiet(page: Page) {
  await expect(refreshButton(page)).toBeEnabled();
  if (before) {
    await expect(statusButton(page)).toHaveAccessibleDescription("OK");
  } else {
    await expect(statusButton(page)).toHaveCount(0);
    await expect(statusProgress(page)).toHaveCount(0);
  }
}

async function expectProgress(page: Page, description: string | RegExp = "Syncing…") {
  await expect(refreshButton(page)).toBeDisabled();
  const progress = before ? statusButton(page) : statusProgress(page);
  await expect(progress).toHaveAccessibleDescription(description);
  if (!before) {
    await expect(statusButton(page)).toHaveCount(0);
    await expect(progress).toHaveJSProperty("tabIndex", -1);
  }
  return progress;
}

async function openFailure(page: Page, key: "Enter" | "Space") {
  const failure = statusButton(page);
  await expect(failure).toHaveAccessibleDescription("Failed");
  await refreshButton(page).focus();
  await page.keyboard.press("Shift+Tab");
  await expect(failure).toBeFocused();
  await page.keyboard.press(key);
  const details = page.getByRole("group", { name: syncLabel });
  await expect(details).toBeVisible();
  return details;
}

async function closeFailure(page: Page) {
  await page.keyboard.press("Escape");
  await expect(page.getByRole("group", { name: syncLabel })).toBeHidden();
  await expect(statusButton(page)).toBeFocused();
}

async function openAcademicPage(page: Page, name: string) {
  const back = page.getByRole("main").getByRole("button", { name: "Back", exact: true });
  if (await back.isVisible()) await back.click();
  else await page.getByRole("navigation").getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("region", { name: "Academic", exact: true }).getByRole("button", { name, exact: true }).click();
}

test("sync status acceptance: overlapping global reads, failure, recovery and toolbar keyboard order", async ({
  page, schoolHandler, backendHandler,
}) => {
  const moodle = fakeAssignmentSchool();
  const backend = fakeEmptyTigerSync({}, (request, response) => {
    if (request.url?.startsWith("/v4/bulletins")) {
      return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
        items: [{
          id: 105, title: "Fixture bulletin", title_clean: null, canonical_org: "student_affairs",
          summary: null, posted_at: "2026-11-26T00:00:00Z",
        }],
        next_cursor: null,
      }));
    }
    return fakeTeachingTerm(request, response);
  });
  const releaseMoodle = Promise.withResolvers<void>();
  const releaseBackend = Promise.withResolvers<void>();
  const requests = new Set<string>();
  let holding = false;
  schoolHandler.respond = async (request, response) => {
    if (holding && request.url?.startsWith("/webservice/rest/server.php")) {
      requests.add("Moodle");
      await releaseMoodle.promise;
    }
    if (request.url === "/QueryCourse/api//courses") {
      return response.end(JSON.stringify([{ CourseNo: "CS200001", Semester: "1142", CourseName: "Networks", Node: "M1" }]));
    }
    return moodle(request, response);
  };
  backendHandler.respond = async (request, response) => {
    if (holding && request.url === "/v4/sync/revision") {
      requests.add("TigerSync");
      await releaseBackend.promise;
      return response.writeHead(503).end();
    }
    return backend(request, response);
  };

  await page.emulateMedia({ colorScheme: "light", reducedMotion: "no-preference" });
  await page.clock.install();
  await expect(await signInToSchool(page)).toHaveCount(0);
  await expect(assignmentRow(page, "Graph traversal")).toBeVisible();
  await expectQuiet(page);
  holding = true;
  try {
    await refreshButton(page).click();
    await expect.poll(() => [...requests].sort()).toEqual(["Moodle", "TigerSync"]);
    const progress = await expectProgress(page);
    await expect(progress.locator("svg")).toHaveCSS("animation-name", "sync-status-spin");
    await capture(page, "global-loading");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(progress.locator("svg")).toHaveCSS("animation-name", "none");
    await capture(page, "global-reduced-motion");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    releaseBackend.resolve();
    // With the backend request finished and Moodle still held, progress takes precedence.
    await expect(progress.locator("svg")).toHaveCSS("stroke", "rgb(181, 44, 55)");
    await expectProgress(page);
  } finally {
    releaseBackend.resolve();
    releaseMoodle.resolve();
  }
  await expect(refreshButton(page)).toBeEnabled();
  const details = await openFailure(page, "Enter");
  await expect(details.getByRole("term")).toHaveText(["Moodle", "TigerSync", "Last updated"]);
  await expect(details.getByRole("definition")).toHaveText(["OK", "Failed", "Just now"]);
  await capture(page, "global-failed");
  await closeFailure(page);

  holding = false;
  await refreshButton(page).click();
  await expectQuiet(page);
  await capture(page, "global-recovered");

  for (const [name, captureName] of [["Announcements", "bulletin"], ["Class table", "timetable"]] as const) {
    await page.getByRole("navigation").getByRole("button", { name, exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
    let controls: Record<string, Locator>;
    if (name === "Announcements") {
      await expect(page.getByRole("button", { name: /Fixture bulletin/ })).toBeVisible();
      controls = { markAll: page.getByRole("button", { name: "Mark all as read", exact: true }) };
    } else {
      await expect(page.getByRole("table", { name: "Class table" }).getByText("Networks")).toBeVisible();
      controls = {
        semester: page.getByRole("button", { name: "Semester 1142", exact: true }),
        addTable: page.getByRole("button", { name: "Add class table", exact: true }),
      };
    }
    await expectQuiet(page);
    await refreshButton(page).focus();
    await capture(page, captureName, controls);
    await page.keyboard.press("Shift+Tab");
    if (before) await expect(statusButton(page)).toBeFocused();
    else await expect(page.getByRole("button", { name: "Settings", exact: true })).toBeFocused();
    await capture(page, `${captureName}-shift-tab`);
    await page.keyboard.press("Tab");
    await expect(refreshButton(page)).toBeFocused();
  }
});

const schoolStatusTest = test.extend({
  desktopOptions: async ({ desktopOptions }, use) => {
    await use({ ...desktopOptions, testKeystore: "available" });
  },
});

schoolStatusTest("sync status acceptance: scores and information system show their own progress and failures", async ({
  page, schoolHandler, backendHandler,
}) => {
  const transcriptPath = "/StuScoreQueryServ/StuScoreQuery/DisplayAll";
  const portalPath = "/EN/student";
  const transcript = `<div class="box"><div class="box-header"><h2>歷年學業成績列表</h2></div>
    <table><tr><td>#</td><td>學期</td><td>課號</td><td>課名</td><td>學分</td>
    <td>成績</td><td>備註</td><td>向度</td><td>遠距</td></tr>
    <tr><td>1</td><td>1142</td><td>CS101</td><td>Fixture course</td><td>3</td>
    <td>A+</td><td></td><td></td><td>否</td></tr></table></div>`;
  const portal = `<div id="service"><div id="service-1"><ul>
    <li><a href="https://courseselection.ntust.edu.tw/">Fixture course selection</a></li>
    </ul></div></div>`;
  const school = fakeSchoolLogin({ englishPortalPage: portal });
  backendHandler.respond = fakeEmptyTigerSync({}, fakeTeachingTerm);
  let heldPath = "";
  let fail = false;
  let received = 0;
  let release = Promise.withResolvers<void>();
  schoolHandler.respond = async (request, response) => {
    const path = request.url;
    const isPortal = path === portalPath && request.headers.cookie === "portal-session=yes";
    if (path !== transcriptPath && !isPortal) return school(request, response);
    if (path === heldPath) {
      received++;
      await release.promise;
      if (fail) {
        if (isPortal) return response.destroy();
        return response.end("<html>Unreadable fixture</html>");
      }
    }
    return response.writeHead(200, { "content-type": "text/html; charset=utf-8" })
      .end(isPortal ? portal : transcript);
  };

  await page.emulateMedia({ colorScheme: "light" });
  await page.clock.install();
  await expect(await signInToSchool(page)).toHaveCount(0);
  for (const { name, prefix, path, row, result } of [
    { name: "Scores", prefix: "scores", path: transcriptPath, row: "Grade system", result: page.getByRole("cell", { name: "A+" }) },
    { name: "Information System", prefix: "information", path: portalPath, row: "Information System",
      result: page.getByRole("button", { name: "Fixture course selection" }) },
  ]) {
    received = 0;
    fail = true;
    release = Promise.withResolvers<void>();
    heldPath = path;
    try {
      await openAcademicPage(page, name);
      await expect.poll(() => received).toBe(1);
      await expectProgress(page, /^Syncing…/);
      await capture(page, `${prefix}-loading`);
    } finally {
      release.resolve();
    }
    await expect(refreshButton(page)).toBeEnabled();
    const details = await openFailure(page, "Space");
    await expect(details.getByRole("term").first()).toHaveText(row);
    await expect(details.getByRole("definition").first()).toHaveText("Failed");
    await capture(page, `${prefix}-failed`);
    await closeFailure(page);

    fail = false;
    await refreshButton(page).click();
    await expect(result).toBeVisible();
    await expectQuiet(page);
    expect(received).toBe(2);
    await capture(page, `${prefix}-recovered`);
  }
});

test("sync status acceptance: signed-out scores and information system have no status control", async ({ page }) => {
  await skipStartupLogin(page);
  for (const feature of ["Scores", "Information System"]) {
    await openAcademicPage(page, feature);
    await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
    await expect(statusButton(page)).toHaveCount(0);
    await expect(statusProgress(page)).toHaveCount(0);
  }
});
