import { once } from "node:events";
import { createServer } from "node:http";
import { version } from "../package.json";
import { expectAboutVersion } from "./fixtures/about-version.mjs";
import { expect, skipStartupLogin, test } from "./fixtures/electron";
import { test as networkTest } from "./fixtures/network";

networkTest("設定透過桌面介面顯示版本", async ({ desktop, page }) => {
  const messages = await page.evaluate(async () => (await window.tigerDuck.getLocalization()).messages);
  await skipStartupLogin(page, messages.onboarding_skip_for_now);
  const opened = desktop.waitForEvent("window");
  await page.getByRole("button", { name: messages.feature_settings, exact: true }).click();
  const settings = await opened;
  await settings.getByRole("tab", { name: messages.settings_section_about, exact: true }).click();
  await expectAboutVersion(settings, messages.desktop_about_version_value, version);
  expect(await page.evaluate(() => Object.keys(window.tigerDuck).sort()))
    .toEqual([
      "answerTlsPinPrompt",
      "clearMoodleCache",
      "confirmBackendEndpointChange",
      "confirmTigerSyncOff",
      "copyCourseDetail",
      "copyTimetableShareLink",
      "deleteCourse",
      "deleteImportedTimetable",
      "deletesUnsyncedData",
      "downloadedCourseFile",
      "dragCourseFile",
      "forgetPendingCourseFileOpen",
      "getAnnouncementSummary",
      "getAppVersion",
      "getAssignmentMarkConflict",
      "getAssignmentPersonalMarks",
      "getAssignmentSemester",
      "getBackendEndpoint",
      "getBulletin",
      "getBulletinTaxonomy",
      "getCachedAssignments",
      "getCachedBulletin",
      "getCachedBulletinList",
      "getCachedCalendar",
      "getCachedCourseChanges",
      "getCachedCourseMoodleAssignments",
      "getCachedInformationSystem",
      "getCachedScoreHistory",
      "getCachedTimetable",
      "getCourseAnnouncements",
      "getCourseCatalog",
      "getCourseDownloads",
      "getCourseForums",
      "getCourseMaterials",
      "getCourseMembers",
      "getCourseMoodleAssignments",
      "getCourseMoodleGrades",
      "getCourseMoodleSummary",
      "getCourseOverrides",
      "getCourseSyllabus",
      "getDeviceSettings",
      "getDiscussionPosts",
      "getForumDiscussions",
      "getHomeGreeting",
      "getImportedTimetables",
      "getInformationSystem",
      "getLicenses",
      "getLocalization",
      "getMemberProfile",
      "getMoodleCacheSize",
      "getOwnNickname",
      "getReadBulletinIds",
      "getSavedMoodlePage",
      "getSchoolStudentId",
      "getScoreHistory",
      "getSyncStatus",
      "getTigerSyncConflict",
      "getTigerSyncPreferences",
      "getTlsPinPrompt",
      "getUpdateRequired",
      "hasMoodleCourse",
      "historicalTimetable",
      "hurryTransientReads",
      "importTimetable",
      "listBulletins",
      "markDiscussionViewed",
      "onAssignmentMarksSynced",
      "onCourseDownloadsChanged",
      "onCoursesSynced",
      "onDeviceSettingsChanged",
      "onHomeGreetingChanged",
      "onLocalizationChanged",
      "onMoodleCacheCleared",
      "onPenPalsSynced",
      "onSchoolAccountChanged",
      "onSyncStatusChanged",
      "onTimetableLinkAvailable",
      "onTlsPinPromptChanged",
      "onUpdateRequired",
      "openAboutLink",
      "openAssignmentInMoodle",
      "openBulletinLink",
      "openBulletinSource",
      "openCourseFile",
      "openCourseMaterial",
      "openCourseMoodleAssignment",
      "openCourseWebsite",
      "openForumDiscussion",
      "openInformationSystemLink",
      "openLicenseWebsite",
      "openLicensesWindow",
      "openMemberPicture",
      "openMoodleActivity",
      "openMoodleCourse",
      "openServerStatus",
      "openSettingsWindow",
      "openTigerDuckWebsite",
      "penPalLastSharingDevice",
      "reassignCourseColors",
      "refreshAssignments",
      "refreshCalendar",
      "refreshCourseChanges",
      "refreshHomeGreeting",
      "refreshScoreHistory",
      "refreshTimetable",
      "renameImportedTimetable",
      "requestTigerSync",
      "resetBackendEndpoint",
      "resolveAssignmentMarkConflict",
      "resolveTigerSyncConflict",
      "saveBackendEndpoint",
      "saveCourseOverride",
      "setAppLanguage",
      "setAssignmentPersonalMark",
      "setBulletinsRead",
      "setCatalogCourseAdded",
      "setDeviceSetting",
      "setScreenCaptureProtected",
      "setTigerSyncPreferences",
      "signInToSchool",
      "signOut",
      "takeTimetableLink",
      "timetableSemesters",
      "timetableShareTerms",
    ]);
  expect(await page.evaluate(() => typeof window.require)).toBe("undefined");
});

test("畫面無法直接呼叫網路端點", async ({ page }) => {
  let requests = 0;
  await using server = createServer((_request, response) => {
    requests += 1;
    response.setHeader("Access-Control-Allow-Origin", "*");
    response.end("reachable");
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test server address");
  const url = `http://127.0.0.1:${address.port}/`;

  expect(await (await fetch(url)).text()).toBe("reachable");
  const connected = await page.evaluate(async (target) => {
    try {
      await fetch(target, { mode: "no-cors" });
      return true;
    } catch {
      return false;
    }
  }, url);
  expect(connected).toBe(false);
  expect(requests).toBe(1);
});
