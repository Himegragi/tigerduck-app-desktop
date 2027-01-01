import { announcementSummary, summaryAfterView, type AnnouncementSummary } from "../shared/course-announcements";
import { isMaterials, isMembers, isMemberProfile, isGrades, isForums, isDiscussions, isPosts, isNewsCount, isNews } from "./moodle/page-cache";
import { isMoodleActivity } from "../shared/moodle-grades";
import { readMoodleGrades } from "./moodle-grades";
import { app, clipboard, net, shell } from "electron";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { courseForums, forumDiscussions, discussionPosts, markDiscussionViewed, savedMessages } from "./course-forums";
import type { CourseMember } from "../shared/course-members";
import type { ForumFileSource } from "../shared/course-forums";
import { assignmentError, AssignmentMoodleClient, AssignmentRequestError, moodleFailure } from "./assignments/assignment-http";
import { isAssignmentPersonalMark } from "../shared/assignment-personal-marks";
import { isAssignmentComplete, type AssignmentError, type AssignmentRefresh, type CourseMoodleAssignment } from "../shared/assignments";
import { isAboutLink } from "../shared/about-links";
import { bulletinLinkUrl } from "../shared/bulletin-links";
import type { BulletinDetail, BulletinListResult, BulletinPage } from "../shared/bulletins";
import type { CalendarRefreshResult } from "../shared/calendar";
import { courseChangeList } from "../shared/course-changes";
import { courseLanguage, courseOverrideKey } from "../shared/course-overrides";
import { IPC_CHANNELS, type SchoolLoginResult } from "../shared/desktop-api";
import { informationSystemLinkOpens, type InformationSystemResult } from "../shared/information-system";
import type { SyncError, SyncStatus } from "../shared/sync-status";
import { syncEnabled, tigerSyncSwitches, type TigerSyncPreferences } from "../shared/tigersync";
import type { CachedTimetable, TimetableRefresh } from "../shared/timetable";
import { aboutLinkUrls } from "./about-links";
import { accountCacheKey } from "./account-cache-key";
import { assignmentPersonalMarksPath, AssignmentPersonalMarkStore, isSavedAssignmentPersonalMarks } from "./assignments/assignment-personal-marks";
import { announcements, newsForum, savedAnnouncements } from "./course-announcements";
import { fetchCourseMembers, fetchMemberProfile, normalizeCourseMembers } from "./course-members";
import { Assignments, isCourseAssignmentList, isSavedAssignments, type SavedAssignments } from "./assignments/assignments";
import type { BackendEndpoint } from "./backend-endpoint";
import { BackendHttp } from "./backend-http";
import { BackendSession } from "./backend-session";
import { registerHomeGreeting } from "./home-greeting";
import { BulletinCache } from "./bulletin-cache";
import { BulletinClient, BulletinDecodingError, isBulletinId, type FetchedBulletinDetail } from "./bulletin-client";
import { BulletinReadState } from "./bulletin-read-state";
import { CalendarCache, isCalendarEvents } from "./calendar/calendar-cache";
import { CalendarClient } from "./calendar/calendar-client";
import { semesterCode, TeachingTerms } from "./calendar/teaching-terms";
import type { DesktopWindows } from "./desktop-windows";
import type { DeviceSettingsStore } from "./device-settings";
import { BackendEndpointChange } from "./endpoint-change";
import { LocalCache, type CacheSnapshot } from "./local-cache";
import type { AppLocalization } from "./localization";
import { readTestNetworkEndpoints, schoolSourceUrl } from "./network-endpoints";
import { isNetworkUnavailable } from "./network-unavailable";
import { PersonalCaches } from "./personal-caches";
import { informationSystemLinkUrl, openingInformationSystemLink } from "./school/information-system";
import { SchoolInformationSystem } from "./school/information-system-cache";
import { pinSchoolCertificates } from "./school/school-fetch";
import { isSavedScoreHistory, SchoolScoreHistory } from "./school/score-history";
import { moodleOrigin, SchoolRequestError } from "./school/school-http";
import { courseSummary } from "./moodle/course-summary";
import { pinDocumentPath, productionPinDocumentUrl, SchoolTlsPins } from "./school/school-tls-pins";
import { SchoolLogin, type SchoolSession } from "./school/school-login";
import { registerSignOutCheckIpc, SignOutCheck } from "./sign-out-check";
import { SyncStatusSource, type SyncOutcome } from "./sync-status";
import { TransientReads } from "./transient-reads";
import { CourseChangesFeed, isSavedCourseChanges } from "./timetable/course-changes";
import { resetCourseColors, colorTimetable, isSavedColors } from "./timetable/course-colors";
import { isCourseOverrideEdit, isOwnedCourseOverrides, LocalCourseOverrides } from "./timetable/course-overrides";
import { CourseQuery, courseNumberPattern, isRecord, isSemester } from "./timetable/course-selection";
import { syllabusWebsite } from "../shared/course-syllabus";
import { ImportedTimetables, PenPalTimetables, isPendingRemovals, isSavedImports } from "./timetable/imported-timetables";
import { ManualCourses, isSavedCourses } from "./timetable/manual-courses";
import { SchoolTimetable } from "./timetable/timetable";
import { isHistoricalRosters, isOwnedTimetable } from "./timetable/timetable-cache";
import { courseMaterials, savedFiles, savedMaterials } from "./course-materials";
import { CourseDownloads } from "./course-downloads";
import { MoodleFailureError, moodleFailureDetail } from "./moodle/failure";
import { AssignmentMarkSync } from "./tigersync/assignment-marks";
import { TigerSyncClient, TigerSyncDecodeError, TigerSyncError, TigerSyncNotSignedIn } from "./tigersync/client";
import { TigerSyncCoordinator } from "./tigersync/coordinator";
import { DeviceRegistration } from "./tigersync/device-registration";
import { CourseSync, isCourseProgress } from "./tigersync/courses";
import {
  isOwnedPenPalsDocument, migrateLegacyPenPalsDocument, penPalsDocumentCacheName,
  PenPalDocumentSync, PenPalPreferencesStore,
} from "./tigersync/pen-pals-document";
import { penPalDefaultNickname } from "../shared/timetable";
import { isOwnedScheduleDisplay, ScheduleDisplayStore, ScheduleDisplaySync } from "./tigersync/schedule-display";
import { isTigerSyncPreferences, TigerSyncSettings } from "./tigersync/settings";

const tigerDuckWebsite = "https://tigerduck.app";
// AppURLs.serverStatus in the Apple app.
const serverStatusPage = "https://status.tigerduck.app/";

const assignmentSyncErrors: Record<AssignmentError, SyncError> = {
  unreachable: "offline",
  "session-expired": "session-expired",
  "sign-in-failed": "sign-in-failed",
  unavailable: "failed",
};

export function registerDesktopIpc(
  windows: DesktopWindows, localization: AppLocalization, backendEndpoint: BackendEndpoint, deviceSettings: DeviceSettingsStore,
) {
  const endpoints = readTestNetworkEndpoints();
  const userData = app.getPath("userData");
  // The pin document does not follow the API base: it always comes from the TigerDuck server.
  const schoolPins = new SchoolTlsPins(userData, app.getVersion(),
    endpoints.backend ? new URL(pinDocumentPath, endpoints.backend) : productionPinDocumentUrl);
  pinSchoolCertificates(schoolPins);
  // The prompt belongs to the main window only, as the Mac app's sheet does.
  schoolPins.onPromptChanged((prompt) => windows.send("main", IPC_CHANNELS.tlsPinPromptChanged, prompt ?? null));
  void schoolPins.fetchIfDue();
  app.on("browser-window-focus", () => void schoolPins.fetchIfDue());
  const backendHttp = new BackendHttp(() => backendEndpoint.root());
  backendHttp.onUpdateRequired(() => windows.send("main", IPC_CHANNELS.updateRequired));
  const personalCaches = new PersonalCaches(userData);
  // A partial list can confirm an unchanged overview without replacing its snapshot.
  const matchingNewsLists = new Map<LocalCache<AnnouncementSummary | null>, { listAt: string; overviewAt: string }>();
  const syncStatus = new SyncStatusSource();
  const transientReads = new TransientReads((waiting) => syncStatus.setRetryWaiting(waiting));
  const cacheDirectory = join(userData, "feature-cache");
  const teachingTerms = new TeachingTerms(cacheDirectory, backendHttp);
  const school = new SchoolLogin(userData, endpoints.school, transientReads);
  let syllabusQuery = new CourseQuery(endpoints.school);
  const informationSystem = new SchoolInformationSystem(school, personalCaches);
  const scoreHistory = new SchoolScoreHistory(school,
    personalCaches.register("scores/history.json", isSavedScoreHistory), syncStatus);
  const downloads = new CourseDownloads(personalCaches, endpoints.school, () => {
    windows.send("main", IPC_CHANNELS.courseDownloadsChanged, downloads.progress(school.getSession()?.studentId));
  });
  windows.handle(IPC_CHANNELS.getCourseDownloads, () => downloads.progress(school.getSession()?.studentId));
  const calendar = new CalendarCache(
    new LocalCache(join(cacheDirectory, "calendar.json"), isCalendarEvents),
    // Like the Mac app, the school calendar link always comes from TigerDuck's own server.
    new CalendarClient(backendHttp, () => backendEndpoint.defaultRoot(), transientReads, endpoints.school),
    school,
  );
  const backend = new BackendSession(userData, app.getVersion(), backendHttp, () => school.savedSignInAt());
  registerHomeGreeting(windows, backendHttp, backend, backendEndpoint);
  const syncSettings = new TigerSyncSettings(personalCaches.register("tigersync/preferences.json", isTigerSyncPreferences));
  const imports = new ImportedTimetables(school, endpoints.school,
    personalCaches.register("timetable/imported.json", isSavedImports),
    personalCaches.register("timetable/pending-removals.json", isPendingRemovals),
    // Pen pals are drawn only while this device's TigerSync and course sync are both on (#216).
    async () => {
      const session = school.getSession();
      if (!session) return false;
      const preferences = await syncSettings.read(session.studentId, () => school.getSession() === session);
      return syncEnabled(preferences.value, "sync_courses");
    });
  const timetableCache = personalCaches.register("timetable/current.json", isOwnedTimetable);
  const colorCache = personalCaches.register("timetable/course-colors.json", isSavedColors);
  const timetable = new SchoolTimetable(school, timetableCache,
    personalCaches.register("timetable/historical-rosters.json", isHistoricalRosters), cacheDirectory, endpoints.school,
    teachingTerms, syncStatus);
  const courseOverrides = new LocalCourseOverrides(school, timetable,
    personalCaches.register("timetable/course-overrides.json", isOwnedCourseOverrides));
  const syncClient = new TigerSyncClient(backend, backendHttp, transientReads);
  const manualCourses = new ManualCourses(personalCaches.register("timetable/manually-added.json", isSavedCourses),
    syncClient, () => school.getSession());
  // The synced `pen_pals` document store (#219): an account-owned snapshot registered with
  // the shared personal caches, so the sign-out clear forgets it like every other snapshot.
  // Older builds kept it in a standalone file; migrate that copy in before anything reads it.
  migrateLegacyPenPalsDocument(join(userData, "pen-pals-document.json"),
    join(userData, "feature-cache", "personal", penPalsDocumentCacheName));
  const penPalPreferences = new PenPalPreferencesStore(
    personalCaches.register(penPalsDocumentCacheName, isOwnedPenPalsDocument),
    undefined,
    // Mac `PenPalPreferences` holds the list store: a rename records the list as drawn when
    // it takes the store lock, never a snapshot read before a sync adopted newer names.
    async () => (await imports.readAll())?.people ?? []);
  const penPals = new PenPalTimetables(school, endpoints.school, imports, syncClient,
    () => courseLanguage(localization.getCurrent().locale),
    () => windows.broadcast(IPC_CHANNELS.penPalsSynced), penPalPreferences);
  const courseSync = new CourseSync(syncClient, timetable, courseOverrides, manualCourses,
    personalCaches.register("tigersync/courses.json", isCourseProgress));
  const courseChanges = new CourseChangesFeed(school, syncClient,
    personalCaches.register("timetable/course-changes.json", isSavedCourseChanges),
    () => backendHttp.currentRoot(), async (session, isCurrent) => {
      const [semester, own, allPeople] = await Promise.all([
        teachingTerms.current(), readOwnTimetable(session, isCurrent), imports.read(),
      ]);
      if (!isCurrent()) return;
      // Drawn pen pal numbers, paused and frozen tables included, join the teaching-term list in
      // `courseChangeList` (#226). `imports.read()` already hides pen pals while this device's own
      // sync is off. No pairing identity is sent with the query.
      const people = allPeople;
      if (own?.data.semester === semester) {
        return courseChangeList(semester, own.data.courses.map(course => course.courseNo), people);
      }
      // Selection may already be open for next term. Use the same stored rosters, additions
      // and exclusions as Share class table, even when the school roster is unavailable.
      const terms = await courseSync.shareTerms(session, isCurrent);
      if (!isCurrent()) return;
      const teaching = terms.find(term => term.semester === semester);
      if (own || teaching || people.length) return courseChangeList(semester, teaching?.courseNos ?? [], people);
    });
  const assignmentCaches = new Map<string, LocalCache<SavedAssignments>>();
  const assignments = new Assignments((studentId) => {
    const key = accountCacheKey(studentId);
    const cache = assignmentCaches.get(key) ?? personalCaches.register(`assignments/${key}.json`, isSavedAssignments);
    assignmentCaches.set(key, cache);
    return cache;
  }, school, endpoints.school, teachingTerms, timetable, transientReads);
  const bulletinSources = new Map<number, string>();
  const bulletinStores = new Map<string, { cache: BulletinCache; history: BulletinReadState }>();
  const historyDirectory = personalCaches.registerDirectory("bulletin-history", async () => {
    const stores = [...bulletinStores.values()];
    bulletinStores.clear();
    await Promise.all(stores.map(({ history }) => history.drain()));
  });
  const assignmentPersonalMarks = new AssignmentPersonalMarkStore(
    personalCaches.register(assignmentPersonalMarksPath, isSavedAssignmentPersonalMarks),
  );
  const assignmentMarkSync = new AssignmentMarkSync(syncClient, assignments, assignmentPersonalMarks);
  let signingOut: Promise<void> | undefined;
  let signingIn = false;
  let typedSignIn: Promise<void> = Promise.resolve();
  // The TigerSync switch's latest position on the sign-in under way, as Mac's writes the setting itself.
  let signInTigerSync = false;
  deviceSettings.choiceHandler = (key, value) => {
    if (key === "cloudSyncEnabled" && typeof value === "boolean") signInTigerSync = value;
  };
  // Until the launch's automatic sign-in ends, TigerSync has no school connection to sync with.
  let restoring = true;
  let changingEndpoint = false;
  let bulletinRefresh: { lastUpdatedAt?: string } = {};
  let writingSyncPreferences = false;
  // The synced display document is not a personal cache: like the Mac app's account keys it stays
  // through a voluntary sign-out for the same student's return (unsent changes included) and is forgotten
  // when another student signs in, inside `ScheduleDisplayStore.adoptOwner` — run at the
  // successful school sign-in and at restore, before the account is published or used, so it
  // never waits for the backend or the device registration.
  const scheduleDisplay = new ScheduleDisplayStore(
    new LocalCache(join(userData, "schedule-display.json"), isOwnedScheduleDisplay), deviceSettings);
  const scheduleDisplaySync = new ScheduleDisplaySync(syncClient, scheduleDisplay);
  const penPalDocumentSync = new PenPalDocumentSync(syncClient, penPalPreferences, imports,
    () => windows.broadcast(IPC_CHANNELS.penPalsSynced));
  const tigerSync = new TigerSyncCoordinator(windows, school, backend, syncClient, syncSettings, courseSync,
    assignmentMarkSync, syncStatus,
    new DeviceRegistration(syncClient, backend, syncStatus, () => localization.getCurrent().locale),
    () => !!signingOut || signingIn || restoring || writingSyncPreferences || changingEndpoint,
    scheduleDisplaySync, penPalDocumentSync,
    async (pass) => { await penPals.refresh(pass.account); });
  // A display choice made here syncs at once, like the Mac app's `box.onChange`; queued while
  // offline or TigerSync is off, the next pass sends it.
  deviceSettings.scheduleChangeHandler = async (key, value) => {
    if (await scheduleDisplay.change(key, value)) void tigerSync.request();
  };
  // Like Mac, a retry that gets back into the school signs in to TigerDuck too.
  school.onSignedInAgain(() => void tigerSync.request());
  const signOutCheck = new SignOutCheck(school, syncSettings, courseOverrides, courseSync,
    assignmentPersonalMarks, manualCourses, assignmentMarkSync, scheduleDisplay, penPalPreferences);
  registerSignOutCheckIpc(windows, signOutCheck);
  // A restored sign-in adopts its display choices before anything publishes or uses the
  // account, independent of the network; the sync pass retries on failure.
  let adopted = false;
  async function adoptRestoredChoices() {
    const session = school.getSession();
    if (!session || adopted) return;
    adopted = true;
    try {
      await scheduleDisplay.adoptOwner(session.studentId, () => school.getSession() === session);
    } catch (error) {
      console.error("Unable to adopt the restored student's display choices", error);
    }
  }
  // Settles once the saved account, if any, can be shown: the automatic sign-in may still be running.
  const accountKnown = Promise.withResolvers<void>();
  // A revocation left unfinished is acted on before any saved sign-in is restored or posted.
  const restoringSchool = finishPendingSignOut().then((signedOut) => signedOut ? undefined :
    school.restore(net.isOnline(), async () => {
      await adoptRestoredChoices();
      accountKnown.resolve();
    }).then(adoptRestoredChoices)).finally(() => {
    restoring = false;
    accountKnown.resolve();
  }).then(() => {
    void tigerSync.request();
  });
  const endpointChange = new BackendEndpointChange(backendEndpoint, signOutCheck, {
    async isSignedIn() {
      await restoringSchool;
      return !!school.getSession() || await backend.isSignedIn();
    },
    signOut,
  });
  // Mac's endpointDidChange: what the old backend served is not shown as the new one's.
  backendEndpoint.onChange(() => {
    bulletinRefresh = {};
    bulletinSources.clear();
    courseChanges.forget();
    tigerSync.cancel();
    void Promise.all([teachingTerms.forget(), calendar.forget()]);
  });

  function signOutOfSchool() {
    matchingNewsLists.clear();
    return school.signOut();
  }

  // Like the Mac app's SignOutPlan.school, clearing the account also turns TigerSync off for the next sign-in.
  async function clearAccount(revokedStudent?: string) {
    const student = school.getSession()?.studentId;
    syllabusQuery = new CourseQuery(endpoints.school);
    bulletinRefresh = {};
    bulletinSources.clear();
    courseChanges.forget();
    calendar.cancel();
    informationSystem.clear();
    scoreHistory.clear();
    tigerSync.clear();
    syncStatus.reset();
    assignments.clear(school.getSession());
    const outcomes = await Promise.allSettled([
      signOutOfSchool(),
      personalCaches.clear(),
      // Older builds stored read IDs without an account or backend. Only ever delete that file.
      new BulletinReadState(join(userData, "bulletin-read-ids.json")).clear(),
      backend.signOut(),
      deviceSettings.set("cloudSyncEnabled", false),
    ]);
    // The pen_pals document is a registered personal cache, so the shared clear above
    // already forgot it; it is also forgotten here explicitly (Mac
    // `SignOutPlan.forgetAccount`): the confirmed sign-out deletes the local copy and
    // its queued changes whatever TigerSync or the backend then do, and the next sign-in
    // re-fetches what the server holds. This also runs on an account change, which signs
    // the previous student out first. It runs after the school sign-out above has settled,
    // so a sync pass from the ended session sees itself as no longer current and cannot
    // write the document back behind the clear.
    outcomes.push(...await Promise.allSettled([penPalPreferences.forgetAccount()]));
    // A refresh may have confirmed revocation while an ordinary sign-out waited for it.
    const revoked = revokedStudent ?? (student && backend.isRevoked(student) ? student : undefined);
    if (revoked) outcomes.push(...await Promise.allSettled([scheduleDisplay.forgetRevoked(revoked)]));
    if (outcomes.some((outcome) => outcome.status === "rejected")) {
      throw new Error("Unable to clear local account data");
    }
    // Any finished clear leaves a revoked session nothing more to sign out.
    await backend.settlePendingSignOut();
  }

  // Signs in to the school, applies the sign-in screen's TigerSync choice and signs in to the
  // backend. Every window hears of a successful sign-in.
  async function signInAs(studentId: string, password: string, previous: SchoolSession | undefined): Promise<SchoolLoginResult> {
    const result = await school.signIn({ studentId, password });
    const session = school.getSession();
    if (!result.ok || !session?.connection) return result;
    // A typed sign-in replaces the session even when the student stays the same.
    matchingNewsLists.clear();
    syllabusQuery = new CourseQuery(endpoints.school);
    // Like Mac's `DisplayChoicesOwner.forgetChoices(unlessOwnedBy:)` on a successful school
    // sign-in: before the new student is published or any backend sync uses the account, the
    // previous student's choices are forgotten (this student's own choices are kept).
    try {
      await scheduleDisplay.adoptOwner(session.studentId, () => school.getSession() === session);
    } catch {
      if (school.getSession() !== session) return { ok: false, error: "busy" } as const;
      await signOutOfSchool().catch(() => {});
      return { ok: false, error: "school-unavailable" } as const;
    }
    if (school.getSession() !== session) return { ok: false, error: "busy" } as const;
    assignments.clear(previous);
    tigerSync.clear();
    syncStatus.reset();
    // Signing in again as the same student shows no switch and leaves the TigerSync setting alone.
    const signingInAgain = previous?.studentId === session.studentId;
    // Like MacLoginView's switch, the choice holds for this sign-in before anything syncs. A choice
    // that cannot be saved must not leave TigerSync running on its default, so the sign-in is undone.
    let applied: boolean | undefined;
    const applyTigerSyncChoice = async () => {
      while (!signingInAgain && applied !== signInTigerSync) {
        const enabled = signInTigerSync;
        await syncSettings.change(session.studentId, { cloud_sync_enabled: enabled }, () => school.getSession() === session);
        applied = enabled;
      }
    };
    const undo = async () => {
      if (school.getSession() === session) await signOutOfSchool().catch(() => {});
      return { ok: false, error: "school-unavailable" } as const;
    };
    try {
      await applyTigerSyncChoice();
    } catch {
      return undo();
    }
    if (school.getSession() !== session) return { ok: false, error: "busy" } as const;
    const backendError = await backend.signIn(
      { studentId: session.studentId, moodleToken: session.connection.moodleToken },
      () => school.getSession() === session,
    );
    if (school.getSession() !== session) return { ok: false, error: "busy" } as const;
    // The switch may have moved while TigerDuck was answering.
    try {
      await applyTigerSyncChoice();
    } catch {
      return undo();
    }
    if (school.getSession() !== session) return { ok: false, error: "busy" } as const;
    syncStatus.setBackendError(backendError);
    const login = backendError ? { ...result, backendError } : result;
    windows.broadcast(IPC_CHANNELS.schoolAccountChanged, login);
    return login;
  }

  function signOut(revokedStudent?: string) {
    if (signingOut) return signingOut;
    signingOut = clearAccount(revokedStudent).finally(() => {
      signingOut = undefined;
    });
    void signingOut.then(() => windows.broadcast(IPC_CHANNELS.schoolAccountChanged, null), () => {});
    return signingOut;
  }

  // Spec #11 story 18, not Mac: a session ended elsewhere signs this computer out.
  async function endRevokedSession(studentId: string) {
    // A sign-in under way may replace the ended session, or the account it belonged to.
    await typedSignIn;
    const current = school.getSession()?.studentId;
    if (!backend.isRevoked(studentId) || (current !== undefined && current !== studentId)) return;
    await signOut(studentId).catch((error: unknown) => {
      // The next launch tries the clear again; no window stays signed in meanwhile.
      windows.broadcast(IPC_CHANNELS.schoolAccountChanged, null);
      throw error;
    });
  }
  /** At launch: finishes a revocation's sign-out. True when the saved account is not to be restored. */
  async function finishPendingSignOut() {
    const ended = await backend.pendingSignOut();
    if (!ended) return false;
    const saved = await school.savedStudentId().catch(() => undefined);
    if (saved !== undefined && saved !== ended) {
      await backend.settlePendingSignOut();
      return false;
    }
    await clearAccount(ended).catch((error: unknown) => console.error("Unable to end the revoked session", error));
    return true;
  }
  backend.onSessionRevoked((studentId) => {
    void endRevokedSession(studentId).catch((error: unknown) => console.error("Unable to end the revoked session", error));
  });

  windows.handle(IPC_CHANNELS.getAppVersion, (args) => {
    if (args.length !== 0) throw new Error("Invalid app version request");
    return app.getVersion();
  });
  windows.handle(IPC_CHANNELS.getLocalization, (args) => {
    if (args.length !== 0) throw new Error("Invalid localization request");
    return localization.getCurrent();
  });
  windows.handle(IPC_CHANNELS.setAppLanguage, (args) => {
    if (args.length !== 1) throw new Error("Invalid app language request");
    return localization.setLanguage(args[0]).then((current) => {
      windows.broadcast(IPC_CHANNELS.localizationChanged, current);
      return current;
    });
  });
  windows.handle(IPC_CHANNELS.openSettingsWindow, async (args) => {
    if (args.length !== 0) throw new Error("Invalid settings window request");
    await windows.show("settings");
  });
  windows.handle(IPC_CHANNELS.getUpdateRequired, (args) => {
    if (args.length !== 0) throw new Error("Invalid update required request");
    return backendHttp.isUpdateRequired();
  });
  let moodleGeneration = 0;
  let clearingMoodle: Promise<void> | undefined;
  windows.handle(IPC_CHANNELS.getMoodleCacheSize, async args => {
    if (args.length) throw new Error("Invalid Moodle cache size request");
    await clearingMoodle;
    return personalCaches.moodleSize();
  });
  windows.handle(IPC_CHANNELS.clearMoodleCache, async args => {
    if (args.length) throw new Error("Invalid Moodle cache clear request");
    if (!clearingMoodle) {
      ++moodleGeneration;
      matchingNewsLists.clear();
      assignments.clear(school.getSession());
      clearingMoodle = personalCaches.clearMoodle().finally(() => { clearingMoodle = undefined; });
      // Told once the files are gone, so that what reads again finds nothing saved.
      void clearingMoodle.then(() => windows.broadcast(IPC_CHANNELS.moodleCacheCleared), () => {});
    }
    await clearingMoodle;
    return personalCaches.moodleSize();
  });
  windows.handle(IPC_CHANNELS.getBackendEndpoint, (args) => {
    if (args.length !== 0) throw new Error("Invalid backend endpoint request");
    return backendEndpoint.state();
  });
  windows.handle(IPC_CHANNELS.saveBackendEndpoint, (args) => {
    const [value] = args;
    if (args.length !== 1 || typeof value !== "string" || value.length > 2048) {
      throw new Error("Invalid backend endpoint update");
    }
    return endpointChange.save(value);
  });
  windows.handle(IPC_CHANNELS.resetBackendEndpoint, (args) => {
    if (args.length !== 0) throw new Error("Invalid backend endpoint reset");
    return endpointChange.reset();
  });
  windows.handle(IPC_CHANNELS.confirmBackendEndpointChange, async (args) => {
    if (args.length !== 0) throw new Error("Invalid backend endpoint confirmation");
    // No sign-in starts between the sign-out and the new endpoint being stored.
    changingEndpoint = true;
    calendar.cancel();
    tigerSync.cancel();
    try {
      return await endpointChange.confirm();
    } finally {
      changingEndpoint = false;
    }
  });
  windows.handle(IPC_CHANNELS.getTlsPinPrompt, (args) => {
    if (args.length !== 0) throw new Error("Invalid certificate prompt request");
    return schoolPins.currentPrompt() ?? null;
  });
  windows.handle(IPC_CHANNELS.answerTlsPinPrompt, (args) => {
    const [id, proceed] = args;
    if (args.length !== 2 || !Number.isSafeInteger(id) || typeof proceed !== "boolean") {
      throw new Error("Invalid certificate prompt answer");
    }
    return schoolPins.answerPrompt(id as number, proceed);
  });
  windows.handle(IPC_CHANNELS.openTigerDuckWebsite, (args) => {
    if (args.length !== 0) throw new Error("Invalid website request");
    return shell.openExternal(tigerDuckWebsite);
  });
  windows.handle(IPC_CHANNELS.copyCourseDetail, (args) => {
    const [value] = args;
    if (args.length !== 1 || typeof value !== "string" || !value.trim()) throw new Error("Invalid course detail");
    return clipboard.writeText(value);
  });
  windows.handle(IPC_CHANNELS.copyTimetableShareLink, (args) => {
    const [link] = args;
    if (args.length !== 1 || typeof link !== "string" || link.length > 32768 ||
        !/^https:\/\/share\.tigerduck\.app\/CLASSTABLE\/1[0-9A-Z]+$/.test(link)) {
      throw new Error("Invalid timetable share link");
    }
    return clipboard.writeText(link);
  });
  windows.handle(IPC_CHANNELS.openAboutLink, (args) => {
    if (args.length !== 1 || !isAboutLink(args[0])) throw new Error("Invalid about link request");
    return shell.openExternal(aboutLinkUrls[args[0]]);
  });
  // The screen asks for itself, so the protection follows the window that shows it.
  windows.handle(IPC_CHANNELS.setScreenCaptureProtected, (args, sender) => {
    if (args.length !== 1 || typeof args[0] !== "boolean") throw new Error("Invalid screen capture request");
    windows.setScreenCaptureProtected(sender, args[0]);
  });
  windows.handle(IPC_CHANNELS.openServerStatus, (args) => {
    if (args.length !== 0) throw new Error("Invalid server status request");
    return shell.openExternal(serverStatusPage);
  });

  function currentBulletins() {
    const session = school.getSession();
    if (!session) return;
    const root = backendHttp.currentRoot();
    const owner = accountCacheKey(JSON.stringify([root, session.studentId]));
    let stores = bulletinStores.get(owner);
    if (!stores) {
      stores = {
        cache: new BulletinCache(personalCaches, `bulletins/${owner}`),
        history: new BulletinReadState(join(historyDirectory, `${owner}.json`)),
      };
      bulletinStores.set(owner, stores);
    }
    // Reopening the same account can reuse its files, but never an in-flight request.
    const isCurrent = () => school.getSession() === session && backendHttp.currentRoot() === root;
    const client = new BulletinClient(path => syncClient.request({
      studentId: session.studentId, signal: AbortSignal.timeout(15_000), isCurrent,
    }, path));
    return { ...stores, client, isCurrent };
  }

  windows.handle(IPC_CHANNELS.getCachedBulletinList, async (args) => {
    if (args.length !== 0) throw new Error("Invalid cached bulletin list request");
    const feed = currentBulletins();
    const snapshot = await feed?.cache.readList();
    return feed?.isCurrent() ? snapshot : undefined;
  });
  windows.handle(IPC_CHANNELS.listBulletins, async (args): Promise<BulletinListResult> => {
    const [cursor] = args;
    if (args.length !== 1 || (cursor !== null && !isBulletinId(cursor))) {
      throw new Error("Invalid bulletin list request");
    }
    const feed = currentBulletins();
    if (!feed) return { ok: false, reason: "failed" };
    if (cursor === null) bulletinRefresh = {};
    const refresh = bulletinRefresh;
    if (!net.isOnline()) return { ok: false, reason: "offline" };
    let page: BulletinPage;
    try {
      page = await feed.client.list(cursor);
    } catch (error) {
      if (!feed.isCurrent() || refresh !== bulletinRefresh) return { ok: false, reason: "failed" };
      if (error instanceof TigerSyncNotSignedIn) return { ok: false, reason: "not-signed-in" };
      if (cursor === null && error instanceof TigerSyncError && error.status >= 300) {
        return { ok: false, reason: "http", status: error.status, snippet: error.snippet };
      }
      // A successful response can fail JSON decoding in TigerSync or schema validation in BulletinClient.
      if (cursor === null && (error instanceof BulletinDecodingError || error instanceof TigerSyncDecodeError)) {
        return { ok: false, reason: "decoding" };
      }
      return { ok: false, reason: isNetworkUnavailable(error) ? "offline" : "failed" };
    }
    if (!feed.isCurrent()) return { ok: false, reason: "failed" };
    const lastUpdatedAt = refresh.lastUpdatedAt ??= new Date().toISOString();
    if (refresh === bulletinRefresh) await feed.cache.recordPage(cursor, page, lastUpdatedAt, feed.isCurrent);
    if (!feed.isCurrent()) return { ok: false, reason: "failed" };
    return { ok: true, data: page, lastUpdatedAt };
  });
  windows.handle(IPC_CHANNELS.getBulletinTaxonomy, async (args) => {
    if (args.length !== 0) throw new Error("Invalid bulletin taxonomy request");
    const feed = currentBulletins();
    if (!feed) throw new Error("Not signed in");
    try {
      const taxonomy = await feed.client.taxonomy();
      if (!feed.isCurrent()) throw new Error("School session changed");
      await feed.cache.recordTaxonomy(taxonomy, feed.isCurrent);
      if (!feed.isCurrent()) throw new Error("School session changed");
      return taxonomy;
    } catch (error) {
      if (!feed.isCurrent()) throw error;
      const cached = await feed.cache.readTaxonomy();
      if (cached && feed.isCurrent()) return cached;
      throw error;
    }
  });
  function toDesktopDetail({ sourceUrl, ...detail }: FetchedBulletinDetail): BulletinDetail {
    const source = schoolSourceUrl(sourceUrl, endpoints.school);
    if (source) bulletinSources.set(detail.id, source);
    else bulletinSources.delete(detail.id);
    return { ...detail, hasSource: source !== undefined };
  }

  windows.handle(IPC_CHANNELS.getCachedBulletin, async (args) => {
    if (args.length !== 1 || !isBulletinId(args[0])) throw new Error("Invalid cached bulletin detail request");
    const feed = currentBulletins();
    const detail = await feed?.cache.readDetail(args[0]);
    return detail && feed?.isCurrent() ? toDesktopDetail(detail) : undefined;
  });
  windows.handle(IPC_CHANNELS.getBulletin, async (args) => {
    if (args.length !== 1 || !isBulletinId(args[0])) throw new Error("Invalid bulletin detail request");
    const feed = currentBulletins();
    if (!feed) throw new Error("Not signed in");
    const detail = await feed.client.detail(args[0]);
    if (!feed.isCurrent()) throw new Error("School session changed");
    await feed.cache.recordDetail(detail, feed.isCurrent);
    if (!feed.isCurrent()) throw new Error("School session changed");
    return toDesktopDetail(detail);
  });
  windows.handle(IPC_CHANNELS.openBulletinSource, (args) => {
    if (args.length !== 1 || !isBulletinId(args[0])) throw new Error("Invalid bulletin source request");
    const source = bulletinSources.get(args[0]);
    if (!source || !school.getSession()) throw new Error("No school source URL for bulletin");
    return shell.openExternal(source);
  });
  windows.handle(IPC_CHANNELS.openBulletinLink, (args) => {
    const url = args.length === 1 ? bulletinLinkUrl(args[0]) : undefined;
    if (!url) throw new Error("Invalid bulletin link request");
    return shell.openExternal(url);
  });
  windows.handle(IPC_CHANNELS.getReadBulletinIds, async (args) => {
    if (args.length !== 0) throw new Error("Invalid bulletin read state request");
    const feed = currentBulletins();
    const result = await feed?.history.getReadIds(feed.isCurrent);
    return feed?.isCurrent() ? result ?? [] : [];
  });
  windows.handle(IPC_CHANNELS.setBulletinsRead, async (args) => {
    const [ids, isRead] = args;
    if (args.length !== 2 || !Array.isArray(ids) || !ids.every(isBulletinId) || typeof isRead !== "boolean") {
      throw new Error("Invalid bulletin read state update");
    }
    const feed = currentBulletins();
    const result = await feed?.history.setRead(ids, isRead, feed.isCurrent);
    return feed?.isCurrent() ? result ?? [] : [];
  });
  windows.handle(IPC_CHANNELS.signInToSchool, async (args) => {
    const [studentId, password, tigerSyncEnabled] = args;
    if (args.length !== 3 ||
        typeof studentId !== "string" || !studentId.trim() || studentId.length > 128 ||
        typeof password !== "string" || !password || password.length > 4096 || typeof tigerSyncEnabled !== "boolean") {
      throw new Error("Invalid school login request");
    }
    if (signingOut || signingIn || changingEndpoint) return { ok: false, error: "busy" } as const;
    signingIn = true;
    const settled = Promise.withResolvers<void>();
    signInTigerSync = tigerSyncEnabled;
    let signedIn = false;
    try {
      // The launch's automatic sign-in goes first. Only then is it known whose account this replaces.
      const stillWanted = school.watchSignOut();
      await restoringSchool.catch(() => {});
      if (!stillWanted() || signingOut || changingEndpoint) return { ok: false, error: "busy" } as const;
      // Only now is it under way. One still waiting for the launch does not hold back a sign-out.
      typedSignIn = settled.promise;
      calendar.cancel();
      tigerSync.cancel();
      const previous = school.getSession();
      // A revocation whose clear has not finished leaves that account to be cleared too.
      const replaced = previous?.studentId ?? await backend.pendingSignOut();
      // Like the Mac app's SchoolAccountSignIn (ADR 0026), signing in as another student first runs the
      // sign-out, so the earlier account's data is gone even when the new password is refused. The
      // sign-in screen has already asked when that deletes data not synced with TigerSync.
      const replacing = !!replaced && replaced !== studentId.trim().toUpperCase();
      if (replacing) {
        const cleared = await clearAccount(previous ? undefined : replaced).then(() => true, () => false);
        if (!cleared) {
          windows.broadcast(IPC_CHANNELS.schoolAccountChanged, null);
          return { ok: false, error: "school-unavailable" } as const;
        }
        // Mac shows no switch while an account is signed in. Once the sign-out has removed it, the
        // switch appears, off, while this sign-in still runs, and can be turned on for it. Like Mac's
        // main window, which then shows the sign-in view, no window keeps the earlier student's pages.
        if (previous) signInTigerSync = false;
        windows.broadcast(IPC_CHANNELS.schoolAccountChanged, null);
      }
      const login = await signInAs(studentId, password, previous);
      signedIn = login.ok;
      return login;
    } finally {
      signingIn = false;
      settled.resolve();
      // Like Mac, a sign-in registers the device with TigerSync straight away.
      if (signedIn) void tigerSync.request();
    }
  });
  windows.handle(IPC_CHANNELS.getSchoolStudentId, async (args) => {
    if (args.length !== 0) throw new Error("Invalid school login status request");
    await accountKnown.promise;
    return school.getSession()?.studentId ?? null;
  });
  windows.handle(IPC_CHANNELS.getCachedScoreHistory, (args) => {
    if (args.length !== 0) throw new Error("Invalid cached score history request");
    return scoreHistory.readCached();
  });
  windows.handle(IPC_CHANNELS.getScoreHistory, (args) => {
    if (args.length !== 0) throw new Error("Invalid score history request");
    return scoreHistory.read();
  });
  windows.handle(IPC_CHANNELS.refreshScoreHistory, (args) => {
    if (args.length !== 0) throw new Error("Invalid score history refresh request");
    return scoreHistory.refresh();
  });
  windows.handle(IPC_CHANNELS.getCachedInformationSystem, async ([language, ...rest]) => {
    const session = school.getSession();
    if (rest.length || !session || (language !== "zh" && language !== "en")) {
      throw new Error("Invalid cached school system request");
    }
    const cached = await informationSystem.readCached(session, language);
    return session === school.getSession() ? cached : undefined;
  });
  windows.handle(IPC_CHANNELS.getInformationSystem, async (args): Promise<InformationSystemResult> => {
    const [language, forceRefresh = false] = args;
    const session = school.getSession();
    if (args.length > 2 || !session || (language !== "zh" && language !== "en") || typeof forceRefresh !== "boolean") {
      throw new Error("Invalid school system request");
    }
    try {
      const result = await informationSystem.read(session, language, forceRefresh);
      return session === school.getSession() ? result : { error: "invalid-response" };
    } catch (error) {
      return { error: session === school.getSession() && error instanceof SchoolRequestError && error.kind === "unreachable"
        ? "unreachable" : "invalid-response" };
    }
  });
  windows.handle(IPC_CHANNELS.openInformationSystemLink, (args) => {
    const url = args.length === 1 ? informationSystemLinkUrl(args[0]) : undefined;
    if (!url) throw new Error("Invalid school service URL");
    const target = new URL(openingInformationSystemLink(url.href));
    if (!informationSystemLinkOpens(target)) throw new Error("Invalid school service URL");
    return shell.openExternal(target.href);
  });
  windows.handle(IPC_CHANNELS.getCachedCalendar, (args) => {
    if (args.length !== 0 || !school.getSession()) throw new Error("Invalid cached calendar request");
    return calendar.read();
  });
  windows.handle(IPC_CHANNELS.refreshCalendar, (args): Promise<CalendarRefreshResult> | CalendarRefreshResult => {
    if (args.length !== 0 || !school.getSession()) throw new Error("Invalid calendar refresh request");
    return syncStatus.track(undefined, async (): Promise<CalendarRefreshResult> => {
      if (signingOut || signingIn || changingEndpoint) return { ok: false, error: "cancelled" };
      return calendar.refresh();
    }, (result) => result.ok ? { ok: true }
      : result.error === "cancelled" ? null : { error: result.error === "offline" ? "offline" : "failed" });
  });
  windows.handle(IPC_CHANNELS.getCachedAssignments, (args) => {
    if (args.length !== 0) throw new Error("Invalid cached assignments request");
    return assignments.read();
  });
  windows.handle(IPC_CHANNELS.getAssignmentSemester, async (args) => {
    const session = school.getSession();
    if (args.length !== 0 || !session) throw new Error("Invalid assignment semester request");
    const semester = await teachingTerms.current();
    return school.getSession() === session ? semester : undefined;
  });
  windows.handle(IPC_CHANNELS.refreshAssignments, async (args): Promise<AssignmentRefresh> => {
    if (args.length > 1 || (args.length === 1 && typeof args[0] !== "boolean"))
      throw new Error("Invalid assignment refresh request");
    const partOfGlobalRefresh = args[0] === true;
    const session = school.getSession();
    if (clearingMoodle) return { error: "unavailable" };
    if (!session) return assignments.refresh();
    const generation = moodleGeneration;
    return syncStatus.track("moodle", async (): Promise<AssignmentRefresh> => {
      const result = await assignments.refresh();
      if (session !== school.getSession()) return { error: "session-expired" };
      if (generation !== moodleGeneration) return { error: "unavailable" };
      // A global refresh already started its own TigerSync pass in parallel; a part
      // finishing late must not start another one, whatever that pass found.
      if (!partOfGlobalRefresh) void tigerSync.request(false);
      return result;
    }, (result): SyncOutcome => {
      if (session !== school.getSession() || generation !== moodleGeneration) return null;
      // Like the Mac app's schoolDataSyncedAt: the time of the last complete Moodle assignment fetch.
      const lastSyncedAt = result.snapshot?.lastUpdatedAt;
      if (!("error" in result)) return { ok: true, lastSyncedAt };
      return { error: assignmentSyncErrors[result.error], lastSyncedAt };
    });
  });
  windows.handle(IPC_CHANNELS.hurryTransientReads, (args) => {
    if (args.length !== 0) throw new Error("Invalid retry request");
    transientReads.hurry();
  });
  windows.handle(IPC_CHANNELS.openAssignmentInMoodle, async (args) => {
    const session = school.getSession();
    if (args.length !== 1 || !session) throw new Error("Invalid Moodle assignment request");
    const assignment = await assignments.find(args[0], session);
    if (!assignment || school.getSession() !== session) throw new Error("Assignment unavailable");
    await openMoodleModule("assign", assignment.cmid);
  });
  async function openMoodleModule(module: string, cmid: number) {
    const url = new URL(`/mod/${module}/view.php`, endpoints.school ?? moodleOrigin);
    url.searchParams.set("id", String(cmid));
    await shell.openExternal(url.href);
  }
  windows.handle(IPC_CHANNELS.signOut, (args) => {
    if (args.length !== 0) throw new Error("Invalid sign-out request");
    return signOut();
  });
  windows.handle(IPC_CHANNELS.getTigerSyncPreferences, async (args) => {
    const session = school.getSession();
    if (args.length !== 0 || !session) throw new Error("Invalid TigerSync preferences request");
    const { value } = await syncSettings.read(session.studentId, () => school.getSession() === session);
    if (session !== school.getSession()) throw new Error("School session changed");
    return value;
  });
  windows.handle(IPC_CHANNELS.setTigerSyncPreferences, async (args) => {
    const [patch] = args;
    const session = school.getSession();
    if (args.length !== 1 || !session || signingOut || writingSyncPreferences || !isRecord(patch) ||
        Object.keys(patch).length === 0 || !Object.entries(patch).every(([key, value]) =>
          tigerSyncSwitches.some((field) => field === key) && typeof value === "boolean")) {
      throw new Error("Invalid TigerSync preferences update");
    }
    writingSyncPreferences = true;
    tigerSync.cancel();
    tigerSync.resetConflict();
    try {
      await syncSettings.change(session.studentId, patch as Partial<TigerSyncPreferences>, () => school.getSession() === session);
      if (school.getSession() !== session) throw new Error("School session changed");
      const { value } = await syncSettings.read(session.studentId, () => school.getSession() === session);
      if (school.getSession() !== session) throw new Error("School session changed");
      // Turning sync off hides pen pals at once; turning it on redraws them (see sync pass below).
      windows.broadcast(IPC_CHANNELS.penPalsSynced);
      return value;
    } finally {
      writingSyncPreferences = false;
      void tigerSync.request();
    }
  });
  windows.handle(IPC_CHANNELS.penPalLastSharingDevice, (args) => {
    const session = school.getSession();
    if (args.length !== 0) throw new Error("Invalid pen pal sharing-device request");
    if (!session) return null;
    return penPals.isLastSharingDevice({
      studentId: session.studentId, signal: AbortSignal.timeout(15_000),
      isCurrent: () => school.getSession() === session,
    });
  });
  windows.handle(IPC_CHANNELS.confirmTigerSyncOff, async (args) => {
    const [which] = args;
    const session = school.getSession();
    if (args.length !== 1 || !session || signingOut || writingSyncPreferences ||
        (which !== "tigerSync" && which !== "courses")) {
      throw new Error("Invalid confirmed TigerSync turn-off");
    }
    writingSyncPreferences = true;
    tigerSync.cancel();
    tigerSync.resetConflict();
    try {
      const value = await tigerSync.confirmOff(which);
      if (school.getSession() !== session) throw new Error("School session changed");
      // Turning sync off hides pen pals at once, as in setTigerSyncPreferences above.
      windows.broadcast(IPC_CHANNELS.penPalsSynced);
      return value;
    } finally {
      writingSyncPreferences = false;
      void tigerSync.request();
    }
  });
  windows.handle(IPC_CHANNELS.getTigerSyncConflict, (args) => {
    const session = school.getSession();
    if (args.length !== 0 || !session) throw new Error("Invalid TigerSync conflict request");
    const courses = courseSync.conflict(session);
    if (!assignmentMarkSync.conflict(session)) return courses;
    return {
      localOnlyCourses: courses?.localOnlyCourses ?? 0,
      serverOnlyCourses: courses?.serverOnlyCourses ?? 0,
      categories: [...courses?.categories ?? [], "sync_assignments"],
    };
  });
  windows.handle(IPC_CHANNELS.resolveTigerSyncConflict, (args) => {
    const session = school.getSession();
    if (args.length !== 1 || typeof args[0] !== "boolean" || !session || signingOut || writingSyncPreferences) {
      throw new Error("Invalid TigerSync conflict answer");
    }
    courseSync.resolve(session, args[0]);
    assignmentMarkSync.resolve(session, args[0]);
    void tigerSync.request();
  });
  windows.handle(IPC_CHANNELS.requestTigerSync, (args) => {
    if (args.length > 1 || (args.length === 1 && typeof args[0] !== "boolean")) {
      throw new Error("Invalid TigerSync request");
    }
    return tigerSync.request(args[0] !== true);
  });
  // Mac's AuthService.asksToSignInAgain: TigerSync is on, the student is signed in to the school and
  // not signing in, the last registration found no TigerDuck session, there still is none, and the
  // school calls the saved password wrong. Without a saved password, which Mac always has, nothing
  // signs in again by itself, so the student is asked too.
  async function asksToSignInAgain(foundNoSession: boolean) {
    const session = school.getSession();
    if (!foundNoSession || !session || signingIn) return false;
    try {
      const [{ value }, hasSession, signsInByItself] = await Promise.all([
        syncSettings.read(session.studentId, () => school.getSession() === session),
        backend.isSignedIn(),
        school.signsInByItself(session.studentId),
      ]);
      return value.cloud_sync_enabled && !hasSession && !signsInByItself && school.getSession() === session;
    } catch {
      return false;
    }
  }
  async function readSyncStatus(): Promise<SyncStatus> {
    const { registration, ...current } = syncStatus.current();
    const [asks, deviceId] = await Promise.all([
      asksToSignInAgain(registration.foundNoSession), backend.clientDeviceId(),
    ]);
    return {
      ...current,
      device: {
        registered: registration.registered, error: registration.error,
        signInFailed: registration.foundNoSession, asksToSignInAgain: asks, deviceId,
      },
    };
  }
  // Reading the device part takes a moment, so changes go out one at a time, in order, and the last
  // one sent always reflects the latest change: a late read can never undo a newer status.
  let broadcasting = false;
  let changedAgain = false;
  syncStatus.onChange(() => {
    changedAgain = true;
    if (broadcasting) return;
    broadcasting = true;
    void (async () => {
      while (changedAgain) {
        changedAgain = false;
        try {
          windows.broadcast(IPC_CHANNELS.syncStatusChanged, await readSyncStatus());
        } catch {
          // The next change sends the status again.
        }
      }
      broadcasting = false;
    })();
  });
  windows.handle(IPC_CHANNELS.getSyncStatus, (args) => {
    if (args.length !== 0) throw new Error("Invalid sync status request");
    return readSyncStatus();
  });
  windows.handle(IPC_CHANNELS.timetableShareTerms, (args) => {
    const session = school.getSession();
    if (args.length || !session) throw new Error("Invalid share terms request");
    return courseSync.shareTerms(session, () => school.getSession() === session);
  });
  windows.handle(IPC_CHANNELS.timetableSemesters, (args) => {
    if (args.length !== 0) throw new Error("Invalid semester catalog request");
    return timetable.semesters();
  });
  async function withCourseColors(session: SchoolSession, snapshot: CachedTimetable) {
    const isCurrent = () => school.getSession() === session;
    if (!isCurrent()) return undefined;
    try {
      const overrides = await courseOverrides.read();
      if (!isCurrent()) return undefined;
      return await colorTimetable(snapshot, accountCacheKey(session.studentId), isCurrent, colorCache, overrides);
    } catch {
      // Keep the timetable available if personal colors cannot be read. Retry on the next load.
      return isCurrent() ? snapshot : undefined;
    }
  }
  windows.handle(IPC_CHANNELS.historicalTimetable, async (args) => {
    if (args.length !== 1 || !isSemester(args[0])) throw new Error("Invalid historical semester");
    const session = school.getSession();
    const result = await timetable.historical(args[0], courseLanguage(localization.getCurrent().locale));
    const current = school.getSession();
    if (session !== current && (current || result.status !== "session-expired")) return { status: "unavailable" };
    if (!session || result.status !== "updated") return result;
    const included = await manualCourses.include(session, result.snapshot);
    if (session !== school.getSession()) return { status: "unavailable" };
    const snapshot = included && await withCourseColors(session, included);
    return snapshot && session === school.getSession() ? { status: "updated", snapshot } : { status: "unavailable" };
  });
  windows.handle(IPC_CHANNELS.refreshTimetable, async (args): Promise<TimetableRefresh> => {
    if (args.length > 1 || (args.length === 1 && typeof args[0] !== "boolean"))
      throw new Error("Invalid timetable refresh request");
    const partOfGlobalRefresh = args[0] === true;
    const session = school.getSession();
    if (!session) return refreshTimetable(partOfGlobalRefresh);
    const result = await syncStatus.track("courseSelection", () => refreshTimetable(partOfGlobalRefresh), (result): SyncOutcome => {
      if (session !== school.getSession() || result.status === "sign-in-failed") return null;
      if (result.status === "updated") return { ok: true };
      return { error: result.status === "unavailable" ? "failed" : result.status };
    });
    return session === school.getSession() ? result : { status: "unavailable" };
  });
  async function refreshTimetable(partOfGlobalRefresh = false): Promise<TimetableRefresh> {
    const session = school.getSession();
    if (session && !net.isOnline()) return { status: "offline" } as const;
    const result = await timetable.refresh(courseLanguage(localization.getCurrent().locale));
    if (school.getSession() !== session) return { status: "unavailable" } as const;
    if (session && result.status === "updated") courseSync.noteSchoolRefresh(session, result.snapshot);
    const cached = session && result.status === "updated" ? await readOwnTimetable(session) : undefined;
    if (school.getSession() !== session) return { status: "unavailable" } as const;
    if (!partOfGlobalRefresh) void tigerSync.request(false);
    if (!session || result.status !== "updated") return result;
    const snapshot = await withCourseColors(session, cached ?? result.snapshot);
    return snapshot && session === school.getSession() ? { status: "updated", snapshot } : { status: "unavailable" };
  }
  windows.handle(IPC_CHANNELS.getCachedCourseChanges, (args) => {
    if (args.length !== 0) throw new Error("Invalid cached course changes request");
    return courseChanges.readCached();
  });
  windows.handle(IPC_CHANNELS.refreshCourseChanges, (args) => {
    if (args.length !== 0) throw new Error("Invalid course changes refresh request");
    return courseChanges.refresh();
  });
  function moodleCourseKey(args: unknown[]) {
    const [semester, courseNo] = args;
    if (args.length !== 2 || !isSemester(semester) || typeof courseNo !== "string" || !courseNumberPattern.test(courseNo)) {
      throw new Error("Invalid Moodle course request");
    }
    return semesterCode(semester) + courseNo;
  }
  async function moodleCourseId(args: unknown[]) {
    const key = moodleCourseKey(args);
    const session = school.getSession();
    if (!session) return;
    const ids = await assignments.courseIds(session);
    if (school.getSession() === session) return ids[key];
  }
  function isForumFileSource(value: unknown): value is ForumFileSource {
    const ids = value as ForumFileSource | null;
    return typeof ids === "object" && !!ids &&
      [ids.forumId, ids.discussionId].every(id => Number.isSafeInteger(id) && id > 0);
  }
  async function courseFileContext(args: unknown[]) {
    if (clearingMoodle) throw new Error("Clearing Moodle cache");
    const generation = moodleGeneration;
    const [semester, courseNo, url, source] = args;
    const session = school.getSession();
    const signedInStill = school.watchSignOut();
    const courseKey = moodleCourseKey([semester, courseNo]);
    if (!session)
      throw new Error("Invalid material request");
    const id = await moodleCourseId([semester, courseNo]);
    const thread = isForumFileSource(source) ? source : undefined;
    if (!id || args.length !== 4 || typeof url !== "string" ||
        (source !== "materials" && source !== "news" && !thread) || school.getSession() !== session)
      throw new Error("Invalid material request");
    const key = courseKey.toLowerCase();
    // A saved copy read as its account left may still be that account's.
    const read = async <T>(cache: { read(): Promise<T> }): Promise<T> => {
      const saved = await cache.read();
      if (school.getSession() !== session) throw new Error("Invalid material request");
      return saved;
    };
    const files = thread
      // The list row's are those of the opening post shown while the thread is not there.
      ? [...(await read(postsPage.cacheFor(session.studentId, String(thread.discussionId))))?.data ?? [],
        ...(await read(discussionsPage.cacheFor(session.studentId, String(thread.forumId))))?.data
          .filter(row => row.id === thread.discussionId) ?? []].flatMap(post => post.attachments ?? [])
      : source === "news"
      ? (await read(newsPage.cacheFor(session.studentId, key)))?.data.flatMap(article => article.attachments ?? [])
      : (await read(materials.cacheFor(session.studentId, key)))?.data.flatMap(s => s.materials.flatMap(m => m.files ?? []));
    // By the address the page has, whatever an earlier version saved.
    const file = files && savedFiles(files).find(item => item.url === url);
    if (!file) throw new Error("Unknown Moodle file");
    // Like Mac's `SignIn.isCurrent`, a sign-out ends the request, and the same student typing the
    // password again changes nothing.
    const current = () => signedInStill() && school.getSession()?.studentId === session.studentId &&
      generation === moodleGeneration;
    return { session, courseKey, id, file, current };
  }
  /** Answers with why a course file failed, for the failures Mac words; others stay errors. */
  async function courseFileAnswer(action: () => Promise<void>) {
    try { await action(); } catch (error) {
      const failure = moodleFailureDetail(error);
      if (!failure) throw error;
      return failure;
    }
  }
  windows.handle(IPC_CHANNELS.downloadedCourseFile, async ([action, ...args]) => {
    if (action !== "check" && action !== "reveal") throw new Error("Invalid material action");
    const { session, id, file, current } = await courseFileContext(args);
    const path = await downloads.completedPath(session.studentId, id, file);
    if (!path || !current()) return false;
    if (action === "reveal") shell.showItemInFolder(path);
    return true;
  });
  windows.handle(IPC_CHANNELS.dragCourseFile, (args, sender) => courseFileAnswer(async () => {
    const { session, id, file, current } = await courseFileContext(args);
    const path = await downloads.completedPath(session.studentId, id, file);
    if (!path || !current()) return;
    const icon = await app.getFileIcon(path);
    if (current() && !sender.isDestroyed()) sender.startDrag({ file: path, icon });
  }));
  // Like Mac's `MoodleFileOpener`, a finished download opens only if its page is still open and it is
  // still the last thing asked for there. Counting keeps a return from bringing the opening back.
  let courseFileActions = 0;
  windows.handle(IPC_CHANNELS.forgetPendingCourseFileOpen, args => {
    if (args.length) throw new Error("Invalid material request");
    courseFileActions += 1;
  });
  windows.handle(IPC_CHANNELS.openCourseFile, async ([semester, courseNo, urlArg, cancel, source, ...extra]) => {
    if (typeof cancel !== "boolean" || extra.length) throw new Error("Invalid material request");
    const action = ++courseFileActions;
    return courseFileAnswer(async () => {
      const { session, courseKey, id, file, current } = await courseFileContext([semester, courseNo, urlArg, source]);
      if (cancel) return downloads.cancel(session.studentId, courseKey, file.url);
      // The connection whose token the download has.
      let connection = session.connection;
      return downloads.open(session.studentId, id, courseKey, file, async (renew, signal) => {
        for (;;) {
          // An ended download starts no renewal, so the saved password is not posted for it.
          signal.throwIfAborted();
          const latest = school.getSession();
          if (!latest || !current()) break;
          const next = !connection ? latest.connection ?? await school.renewSession(latest)
            : renew ? await school.renewMoodleSession(latest, connection) : connection;
          // A sign-in replaced the session meanwhile, so ask with the new one.
          if (school.getSession() !== latest) continue;
          if (next) return (connection = next).moodleToken.wstoken;
          // No renewal starts during a sign-in, which says nothing about the saved password. Like
          // Mac's, the download goes on once the sign-in has its result.
          const signIn = school.signInUnderWay();
          if (!signIn) break;
          await signIn;
        }
        throw new MoodleFailureError({ kind: "missing-credentials" });
      }, current, () => action === courseFileActions);
    });
  });
  const courseAssignmentCaches = new Map<string, LocalCache<CourseMoodleAssignment[]>>();
  function courseAssignmentCache(studentId: string, key: string) {
    const path = `moodle/${accountCacheKey(studentId)}/assignments/${key.toLowerCase()}.json`;
    const existing = courseAssignmentCaches.get(path);
    if (existing) return existing;
    const cache = personalCaches.register(path, isCourseAssignmentList);
    courseAssignmentCaches.set(path, cache);
    return cache;
  }

  windows.handle(IPC_CHANNELS.getCachedCourseMoodleAssignments, async args => {
    const session = school.getSession();
    const key = moodleCourseKey(args);
    if (!session || clearingMoodle) return [];
    const generation = moodleGeneration;
    const saved = await courseAssignmentCache(session.studentId, key).read().catch(() => undefined);
    if (school.getSession() !== session || generation !== moodleGeneration) return [];
    const items = saved?.data ?? await assignments.cachedForCourse(session, key);
    return school.getSession() === session && generation === moodleGeneration ? items : [];
  });
  // Order observations even when multiple responses arrive in the same millisecond.
  let observationTime = 0;
  function nextObservation() {
    observationTime = Math.max(Date.now(), observationTime + 1);
    return new Date(observationTime).toISOString();
  }
  /** The saved copy of each Moodle page, by the page's name. */
  const savedPages = new Map<string, (studentId: string, args: unknown[]) => Promise<CacheSnapshot<unknown> | undefined>>();
  savedPages.set("assignments", (studentId, args) => courseAssignmentCache(studentId, moodleCourseKey(args)).read());
  type OnListSaved = (studentId: string, key: string, snapshotAt: string, current: () => boolean) => Promise<void>;
  function cachedMoodlePage<T>(name: string, valid: (value: unknown) => value is T,
    fetch: (client: AssignmentMoodleClient, id: number, memberId: number | undefined, previous: () => Promise<T | undefined>,
      onListSaved: (callback: OnListSaved) => void) => Promise<T>, scope: "course" | "forum" | "member" = "course",
    observation?: "list" | ((client: AssignmentMoodleClient, studentId: string, key: string, data: T, snapshotAt: string) => Promise<void>),
    // Brings a saved copy, which an earlier version may have written, to what a read gives now.
    asRead: (saved: T) => T = saved => saved) {
    const caches = new Map<string, LocalCache<T>>();
    const revisions = new WeakMap<LocalCache<T>, number>();
    const acceptedRead = new WeakMap<LocalCache<T>, string>();
    function cacheFor(studentId: string, key: string) {
      const path = `moodle/${accountCacheKey(studentId)}/${name}/${key}.json`;
      const cache = caches.get(path) ?? personalCaches.register(path, valid);
      caches.set(path, cache);
      return cache;
    }
    /** Which saved copy a request is for; refuses arguments that name none. */
    function keyOf(args: unknown[]) {
      const memberId = scope === "member" ? args[2] : undefined;
      if (scope === "member" && (args.length !== 3 || typeof memberId !== "number" || !Number.isSafeInteger(memberId) || memberId <= 0))
        throw new Error("Invalid Moodle member request");
      const forumId = args[0];
      if (scope === "forum" && (args.length !== 1 || typeof forumId !== "number" || !Number.isSafeInteger(forumId) || forumId <= 0))
        throw new Error("Invalid Moodle forum request");
      return scope === "forum" ? String(forumId)
        : moodleCourseKey(scope === "member" ? args.slice(0, 2) : args).toLowerCase() + (memberId ? "-" + memberId : "");
    }
    savedPages.set(name, async (studentId, args) => {
      const saved = await cacheFor(studentId, keyOf(args)).read();
      return saved && { ...saved, data: asRead(saved.data) };
    });
    async function read(args: unknown[]) {
      if (clearingMoodle) return { error: "unavailable" };
      const generation = moodleGeneration;
      const session = school.getSession();
      if (!session) return { error: "session-expired" };
      const discussion = scope === "forum";
      const key = keyOf(args);
      const memberId = scope === "member" ? args[2] : undefined;
      const courseArgs = scope === "member" ? args.slice(0, 2) : args;
      const forumId = args[0];
      const cache = cacheFor(session.studentId, key);
      const revision = revisions.get(cache);
      // A list observes the forum before loading its discussions. An overview
      // observes the total when its single request completes.
      const startedAt = observation && nextObservation();
      try {
        const id = discussion ? Number(forumId) : await moodleCourseId(courseArgs);
        if (!id) throw new AssignmentRequestError();
        let connection = session.connection ?? await school.renewSession(session);
        for (let attempt = 0; connection && school.getSession() === session; attempt++) {
          try {
            const client = new AssignmentMoodleClient(connection.moodleToken.wstoken, endpoints.school);
            let listSaved: OnListSaved | undefined;
            const data = await fetch(client, id, typeof memberId === "number" ? memberId : undefined, async () => {
              if (school.getSession() !== session || generation !== moodleGeneration) return;
              const previous = await cache.read();
              if (school.getSession() === session && generation === moodleGeneration) return previous?.data;
            }, callback => { listSaved = callback; });
            if (school.getSession() !== session) break;
            if (generation !== moodleGeneration) return { error: "unavailable" };
            if (revision !== revisions.get(cache)) return { error: "unavailable" };
            if (startedAt) {
              const snapshotAt = observation === "list" ? startedAt : nextObservation();
              await cache.update(() => {
                if (startedAt < (acceptedRead.get(cache) ?? "") || revision !== revisions.get(cache) ||
                    school.getSession() !== session || generation !== moodleGeneration) return;
                acceptedRead.set(cache, startedAt);
                return data;
              }, snapshotAt);
              const current = () => acceptedRead.get(cache) === startedAt && revision === revisions.get(cache) &&
                school.getSession() === session && generation === moodleGeneration;
              if (listSaved && current()) await listSaved(session.studentId, key, snapshotAt, current);
              if (typeof observation === "function" && current())
                await observation(client, session.studentId, key, data, snapshotAt);
              if (school.getSession() !== session) return { error: "session-expired" };
              if (acceptedRead.get(cache) !== startedAt || revision !== revisions.get(cache) ||
                  generation !== moodleGeneration) return { error: "unavailable" };
              return { data, snapshotAt };
            }
            // Asked again as it is written: a change the student made meanwhile may still be on its way to disk,
            // and, like Mac's `MoodleFeed`, this read then loses to it.
            await cache.write(data, () => revision === revisions.get(cache));
            if (revision !== revisions.get(cache)) return { error: "unavailable" };
            return school.getSession() === session ? { data } : { error: "session-expired" };
          } catch (error) {
            if (attempt || assignmentError(error) !== "session-expired") throw error;
            connection = await school.renewMoodleSession(session, connection);
          }
        }
        throw new AssignmentRequestError("session-expired");
      } catch (error) {
        // The session or Moodle cache can change during the previous snapshot read.
        if (school.getSession() !== session) return { error: "session-expired" };
        if (generation !== moodleGeneration) return { error: "unavailable" };
        const saved = await cache.read();
        if (school.getSession() !== session) return { error: "session-expired" };
        if (revision !== revisions.get(cache) || generation !== moodleGeneration) return { error: "unavailable" };
        const failure = moodleFailureDetail(error);
        return { data: saved && asRead(saved.data), ...moodleFailure(error), ...(failure && { failure }),
          snapshotAt: saved?.lastUpdatedAt };
      }
    }
    function update(student: string, key: string, change: (previous: T | undefined, snapshotAt?: string) => T | undefined,
      snapshotAt: string | ((storedAt?: string) => string | undefined)) {
      const cache = cacheFor(student, key);
      return cache.update((previous, storedAt) => {
        const updated = change(previous, storedAt);
        if (updated !== undefined) revisions.set(cache, (revisions.get(cache) ?? 0) + 1);
        return updated;
      }, snapshotAt);
    }
    return { read, cacheFor, update };
  }
  function moodlePage<T>(channel: string, name: string, valid: (value: unknown) => value is T,
    fetch: (client: AssignmentMoodleClient, id: number, memberId?: number) => Promise<T>, scope: "course" | "forum" | "member" = "course") {
    windows.handle(channel, cachedMoodlePage(name, valid, fetch, scope).read);
  }
  const materials = cachedMoodlePage("materials", isMaterials, courseMaterials, "course", undefined,
    savedMaterials);
  windows.handle(IPC_CHANNELS.getCourseMaterials, async args => {
    const session = school.getSession();
    const result = await materials.read(args);
    const id = session && await moodleCourseId(args);
    const weeklyStart = session && id ? await assignments.weeklyStart(session, id) : undefined;
    if (school.getSession() !== session) return { error: "session-expired" };
    return { ...result, data: result.data && { sections: result.data, weeklyStart } };
  });
  const profiles = cachedMoodlePage("profiles", isMemberProfile, fetchMemberProfile, "member");
  windows.handle(IPC_CHANNELS.getMemberProfile, profiles.read);
  let pictureWrite = Promise.resolve();
  const pictures = personalCaches.registerDirectory("member-pictures", () => pictureWrite);
  windows.handle(IPC_CHANNELS.openMemberPicture, async args => {
    const memberId = args[2];
    if (args.length !== 3 || typeof memberId !== "number" || !Number.isSafeInteger(memberId) || memberId <= 0)
      throw new Error("Invalid Moodle member request");
    const key = moodleCourseKey(args.slice(0, 2)).toLowerCase() + "-" + memberId;
    const session = school.getSession();
    if (!session || clearingMoodle) return;
    const generation = moodleGeneration;
    const current = () => school.getSession() === session && generation === moodleGeneration;
    const saved = await profiles.cacheFor(session.studentId, key).read();
    if (!current()) return;
    const picture = saved?.data.picture;
    if (!picture) throw new Error("Member picture unavailable");
    // The profile cache validator accepts only PNG, JPEG, WebP and GIF data URLs.
    const extension = picture.slice("data:image/".length, picture.indexOf(";"));
    const folder = join(pictures, accountCacheKey(session.studentId));
    const path = join(folder, memberId + "." + extension);
    const write = pictureWrite.then(async () => {
      if (!current()) return;
      await mkdir(folder, { recursive: true, mode: 0o700 });
      if (!current()) return;
      await writeFile(path, Buffer.from(picture.slice(picture.indexOf(",") + 1), "base64"), { mode: 0o600 });
    });
    pictureWrite = write.catch(() => {});
    await write;
    if (current() && await shell.openPath(path)) throw new Error("Unable to open member picture");
  });
  const members = cachedMoodlePage("members", isMembers, fetchCourseMembers);
  windows.handle(IPC_CHANNELS.getCourseMembers, async args => {
    const session = school.getSession();
    const result = await members.read(args);
    if (school.getSession() !== session) return { error: "session-expired" };
    // Older offline snapshots can still contain mixed-case IDs in the original sort order.
    if (!result.error || !result.data) return result;
    const data = normalizeCourseMembers(result.data);
    return school.getSession() === session ? { ...result, data } : { error: "session-expired" };
  });
  moodlePage(IPC_CHANNELS.getCourseMoodleGrades, "grades", isGrades, readMoodleGrades);
  const forumsPage = cachedMoodlePage("forums", isForums, courseForums);
  windows.handle(IPC_CHANNELS.getCourseForums, forumsPage.read);
  windows.handle(IPC_CHANNELS.getSavedMoodlePage, async ([name, ...args]) => {
    const saved = typeof name === "string" ? savedPages.get(name) : undefined;
    if (!saved) throw new Error("Invalid saved Moodle page request");
    const session = school.getSession();
    if (!session || clearingMoodle) return {};
    const generation = moodleGeneration;
    const snapshot = await saved(session.studentId, args);
    let data = snapshot?.data;
    if (name === "materials" && data) {
      const id = await moodleCourseId(args);
      data = { sections: data, weeklyStart: id ? await assignments.weeklyStart(session, id) : undefined };
    }
    if (name === "assignments" && data) data = await assignments.withCurrentStatuses(session, data as CourseMoodleAssignment[]);
    if (name === "members" && data) data = normalizeCourseMembers(data as CourseMember[]);
    if (school.getSession() !== session || generation !== moodleGeneration || clearingMoodle) return {};
    return { data, snapshotAt: snapshot?.lastUpdatedAt };
  });
  const discussionsPage = cachedMoodlePage("discussions", isDiscussions, forumDiscussions, "forum", undefined, savedMessages);
  windows.handle(IPC_CHANNELS.getForumDiscussions, discussionsPage.read);
  const postsPage = cachedMoodlePage("posts", isPosts, discussionPosts, "forum", undefined, savedMessages);
  windows.handle(IPC_CHANNELS.getDiscussionPosts, postsPage.read);
  interface PendingNewsView {
    key: string;
    id: number;
    openedAt: string;
    current: () => boolean;
    confirmed?: { listAt: string; overviewAt: string; unread: number; replies: number };
  }
  const pendingNewsViews = new Set<PendingNewsView>();
  windows.handle(IPC_CHANNELS.markDiscussionViewed, async args => {
    const [id] = args;
    const session = school.getSession();
    if (!session || ![1, 4, 5].includes(args.length) || typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0)
      throw new Error("Invalid Moodle discussion request");
    const key = args.length === 5 ? moodleCourseKey(args.slice(1, 3)).toLowerCase() : undefined;
    const [, , , snapshotAt, live] = args;
    if (key && (typeof snapshotAt !== "string" || typeof live !== "boolean")) throw new Error("Invalid announcement snapshot");
    // A thread names its course and forum, whose saved lists then show it as read.
    const [, semester, courseNo, forumId] = args;
    const thread = args.length === 4 ? { course: moodleCourseKey([semester, courseNo]).toLowerCase(), forumId } : undefined;
    if (thread && (typeof forumId !== "number" || !Number.isSafeInteger(forumId) || forumId <= 0))
      throw new Error("Invalid Moodle discussion request");
    const generation = moodleGeneration;
    const displayed = key ? await newsPage.cacheFor(session.studentId, key).read().catch(() => undefined) : undefined;
    const opened = displayed?.lastUpdatedAt === snapshotAt ? displayed?.data.find(row => row.id === id) : undefined;
    const current = () => school.getSession() === session && generation === moodleGeneration && !clearingMoodle;
    let connection = session.connection ?? await school.renewSession(session);
    for (let attempt = 0; connection && school.getSession() === session; attempt++) {
      const client = new AssignmentMoodleClient(connection.moodleToken.wstoken, endpoints.school);
      const pending: PendingNewsView | undefined = key && live && typeof snapshotAt === "string" &&
        opened?.unread === 1 && opened.replies === 0
        ? { key, id, current, openedAt: snapshotAt }
        : undefined;
      if (pending) pendingNewsViews.add(pending);
      try {
        await markDiscussionViewed(client, id).finally(() => {
          if (pending) pendingNewsViews.delete(pending);
        });
      } catch (error) {
        if (attempt || assignmentError(error) !== "session-expired") throw error;
        connection = await school.renewMoodleSession(session, connection);
        continue;
      }
      // Like Mac's `MoodleDiscussionPages.markRead`, the saved lists are marked without reading them again.
      if (thread && current()) {
        let stillUnread: boolean | undefined;
        await discussionsPage.update(session.studentId, String(thread.forumId), rows => {
          if (!current() || !rows?.some(row => row.id === id && row.unread)) return;
          const updated = rows.map(row => row.id === id ? { ...row, unread: false } : row);
          stillUnread = updated.some(row => row.unread);
          return updated;
        }, storedAt => storedAt);
        if (stillUnread === false && current()) await forumsPage.update(session.studentId, thread.course, forums => {
          if (!current() || !forums?.some(row => row.id === thread.forumId && row.unread)) return;
          return forums.map(row => row.id === thread.forumId ? { ...row, unread: false } : row);
        }, storedAt => storedAt);
      }
      if (!key || !displayed || typeof snapshotAt !== "string" || !current()) return;
      const acknowledgedAt = nextObservation();
      let summary: AnnouncementSummary | undefined;
      let marked = 0;
      let markedListAt: string | undefined;
      let confirmedOverviewAt: string | undefined;
      let unreadAfterView: number | undefined;
      let ambiguous: { snapshotAt: string; unread: number } | undefined;
      await newsPage.update(session.studentId, key, (rows, storedAt) => {
        const row = rows?.find(item => item.id === id);
        if (!current() || !rows || !row || !storedAt) return;
        const confirmed = pending?.confirmed;
        // The check describes only its own list. Reconcile a later list against
        // Moodle after the acknowledgement, just like any other refreshed list.
        if (confirmed && confirmed.replies > 0 && storedAt === confirmed.listAt) {
          if (row.unread !== 1 || row.replies !== 0) return;
          const updated = rows.map(item => item.id === id
            ? { ...item, unread: confirmed.unread, replies: confirmed.replies }
            : item);
          summary = announcementSummary(updated);
          return updated;
        }
        if (storedAt !== snapshotAt) {
          if (!opened || storedAt < snapshotAt) return;
          // With no replies in either list, only the opened root post can be unread.
          if (opened.replies !== 0 || row.replies !== 0) {
            ambiguous = { snapshotAt: storedAt, unread: row.unread };
            return;
          }
          if (row.unread === 1 && confirmed?.listAt === storedAt)
            confirmedOverviewAt = confirmed.overviewAt;
        }
        const updated = rows.map(item => item.id === id ? { ...item, unread: 0 } : item);
        marked = Math.min(opened?.unread ?? 0, row.unread);
        markedListAt = storedAt;
        summary = announcementSummary(updated);
        return updated;
      }, storedAt => storedAt);
      if (ambiguous && current()) {
        // A reply may have arrived on either side of Moodle processing the view.
        // Offline, retain the observed count until the next successful refresh.
        const refreshed = ambiguous;
        const courseId = await moodleCourseId(args.slice(1, 3)).catch(() => undefined);
        const forum = courseId && current() && await newsForum(client, courseId).catch(() => undefined);
        const checked = forum && current() && await announcements(client, forum.id).catch(() => undefined);
        if (forum && checked && current()) await newsPage.update(session.studentId, key, (rows, storedAt) => {
          if (!current() || storedAt !== refreshed.snapshotAt || !rows ||
              rows.find(item => item.id === id)?.unread !== refreshed.unread) return;
          const byId = new Map(checked.map(item => [item.id, item]));
          const viewed = byId.get(id);
          if (!viewed) return;
          marked = Math.min(opened?.unread ?? 0, Math.max(0, refreshed.unread - viewed.unread));
          // Only the viewed discussion may lose unread posts. A reply to a different
          // announcement can arrive after Moodle counted the forum but before this list.
          const updated = rows.map(item => {
            const fresh = byId.get(item.id);
            if (!fresh || (item.id !== id && fresh.unread <= item.unread)) return item;
            return { ...item, unread: fresh.unread, replies: fresh.replies ?? item.replies };
          });
          summary = announcementSummary(updated);
          // Neither list necessarily contains every discussion.
          summary.unread = Math.max(summary.unread, announcementSummary(checked).unread);
          if (forum.unread !== undefined) unreadAfterView = Math.max(forum.unread, summary.unread);
          return updated;
        }, storedAt => storedAt);
      }
      const loaded = summary;
      let saved: AnnouncementSummary | undefined;
      if (loaded && live && current())
        await newsCount.update(session.studentId, key, (overview, overviewAt) => {
          if (!current()) return;
          if (overviewAt && overviewAt >= acknowledgedAt) return;
          // Only the forum count observed by the marked list includes its
          // still-unread root. A later independent overview may already exclude it.
          const match = matchingNewsLists.get(newsCount.cacheFor(session.studentId, key));
          if (!overviewAt || overviewAt <= snapshotAt || overviewAt === markedListAt ||
              (match?.overviewAt === overviewAt && match.listAt === markedListAt)) {
            saved = overview && unreadAfterView !== undefined ? { ...overview, unread: unreadAfterView }
              : summaryAfterView(overview, loaded, marked);
            return saved;
          }
          // A separate overview can already include this view. Return its actual
          // count to the panel, correcting it only with newer evidence.
          if (!overview) return;
          saved = overview;
          if (unreadAfterView !== undefined) saved = { ...overview, unread: unreadAfterView };
          else if (ambiguous && loaded.unread > overview.unread) saved = { ...overview, unread: loaded.unread };
          else if (overviewAt === confirmedOverviewAt && loaded.unread === 0 && overview.unread === 1)
            saved = { ...overview, unread: 0 };
          if (saved !== overview) return saved;
        }, overviewAt => overviewAt && overviewAt > snapshotAt ? overviewAt : snapshotAt);
      return current() ? saved : undefined;
    }
    throw new AssignmentRequestError("session-expired");
  });
  async function checkPendingNewsView(client: AssignmentMoodleClient, studentId: string, key: string,
    data: AnnouncementSummary | null, overviewAt: string) {
    if (!pendingNewsViews.size || !data || data.unread <= 0 || !("id" in data) || typeof data.id !== "number") return;
    const views = [...pendingNewsViews].filter(view => view.key === key && view.current());
    if (!views.length) return;
    // Moodle may already have processed the view and counted an unread post
    // outside our list instead. Check the root again after this exact overview.
    const list = await newsPage.cacheFor(studentId, key).read().catch(() => undefined);
    if (!list) return;
    // One check covers every pending root still shown as unread in this list.
    const roots = views.filter(view => view.openedAt < list.lastUpdatedAt &&
      pendingNewsViews.has(view) && view.current() &&
      list.data.some(row => row.id === view.id && row.unread === 1 && row.replies === 0));
    if (!roots.length) return;
    const checked = await announcements(client, data.id).catch(() => undefined);
    if (!checked) return;
    const lastUnread = data.unread === 1 && announcementSummary(checked).unread === 1;
    for (const view of roots) {
      if (!pendingNewsViews.has(view) || !view.current() || overviewAt <= (view.confirmed?.overviewAt ?? "")) continue;
      const post = checked.find(item => item.id === view.id);
      const replies = post?.replies;
      // A new reply matters even when the overview also counts other discussions.
      if (!post || post.unread <= 0 || replies === undefined || (replies === 0 && !lastUnread)) continue;
      view.confirmed = { listAt: list.lastUpdatedAt, overviewAt, unread: post.unread, replies };
    }
  }
  const newsCount = cachedMoodlePage("news-count", isNewsCount, async (client, id, _member, previous) => {
    const forum = await newsForum(client, id);
    if (!forum) return null;
    if (forum.unread !== undefined) return { ...forum, unread: forum.unread };
    // Preserve the last badge, but omit the live forum ID so this fallback
    // cannot be used as evidence for an acknowledgement in flight.
    return { count: forum.count, unread: (await previous())?.unread ?? 0 };
  }, "course", checkPendingNewsView);
  windows.handle(IPC_CHANNELS.getAnnouncementSummary, newsCount.read);
  const newsPage = cachedMoodlePage("news", isNews, async (client, id, _member, _previous, onListSaved) => {
    const news = await newsForum(client, id);
    if (!news) return [];
    const rows = await announcements(client, news.id);
    const { count, unread } = news;
    // A partial list cannot tell us how many unread posts are outside it. Keep
    // its forum observation unless an overview or a view has already superseded it.
    if (rows.length < count && unread !== undefined) onListSaved(async (studentId, key, snapshotAt, current) => {
      const cache = newsCount.cacheFor(studentId, key);
      await cache.update((previous, storedAt) => {
        if (storedAt && storedAt >= snapshotAt) return;
        if (storedAt && previous?.count === count && previous.unread === unread) {
          matchingNewsLists.set(cache, { listAt: snapshotAt, overviewAt: storedAt });
          return;
        }
        return { count, unread };
      }, snapshotAt, current);
    });
    return rows;
  }, "course", "list", savedAnnouncements);
  windows.handle(IPC_CHANNELS.getCourseAnnouncements, newsPage.read);
  moodlePage(IPC_CHANNELS.getCourseMoodleSummary, "summary", (v): v is string => typeof v === "string", courseSummary);
  windows.handle(IPC_CHANNELS.getCourseMoodleAssignments, async args => {
    if (clearingMoodle) return { error: "unavailable" };
    const generation = moodleGeneration;
    const session = school.getSession();
    const id = await moodleCourseId(args);
    if (!session || school.getSession() !== session) return { error: "session-expired" };
    if (!id) return { error: "unavailable" };
    try {
      const items = await assignments.forCourse(id, session);
      if (school.getSession() !== session) return { error: "session-expired" };
      if (generation !== moodleGeneration) return { error: "unavailable" };
      await courseAssignmentCache(session.studentId, moodleCourseKey(args)).write(items);
      return school.getSession() === session ? { items } : { error: "session-expired" };
    } catch (error) {
      return { error: assignmentError(error) };
    }
  });
  windows.handle(IPC_CHANNELS.openForumDiscussion, async args => {
    const [id] = args;
    if (args.length !== 1 || typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0 || !school.getSession()) {
      throw new Error("Invalid Moodle discussion request");
    }
    const url = new URL("/mod/forum/discuss.php", endpoints.school ?? moodleOrigin);
    url.searchParams.set("d", String(id));
    await shell.openExternal(url.href);
  });
  windows.handle(IPC_CHANNELS.openCourseMoodleAssignment, async args => {
    const [cmid] = args;
    if (args.length !== 1 || typeof cmid !== "number" || !Number.isSafeInteger(cmid) || cmid <= 0 || !school.getSession()) {
      throw new Error("Invalid Moodle assignment request");
    }
    await openMoodleModule("assign", cmid);
  });
  windows.handle(IPC_CHANNELS.openCourseMaterial, async args => {
    const [module, cmid] = args;
    if (args.length !== 2 || (module !== "resource" && module !== "url" && module !== "folder") ||
        typeof cmid !== "number" || !Number.isSafeInteger(cmid) || cmid <= 0 || !school.getSession()) {
      throw new Error("Invalid Moodle material request");
    }
    await openMoodleModule(module, cmid);
  });
  windows.handle(IPC_CHANNELS.openMoodleActivity, async ([activity]) => {
    if (!isMoodleActivity(activity) || !school.getSession()) throw new Error("Invalid Moodle activity");
    await openMoodleModule(activity.module, activity.cmid);
  });
  windows.handle(IPC_CHANNELS.hasMoodleCourse, async args => !!(await moodleCourseId(args)));
  windows.handle(IPC_CHANNELS.openMoodleCourse, async args => {
    const id = await moodleCourseId(args);
    if (!id) throw new Error("Moodle course unavailable");
    const url = new URL("/course/view.php", endpoints.school ?? moodleOrigin);
    url.searchParams.set("id", String(id));
    await shell.openExternal(url.href);
  });
  windows.handle(IPC_CHANNELS.getCourseSyllabus, async ([semester, number]) => {
    if (!isSemester(semester) || typeof number !== "string" || !courseNumberPattern.test(number)) {
      throw new Error("Invalid course syllabus request");
    }
    const query = syllabusQuery;
    const result = await query.syllabus(semester, number, courseLanguage(localization.getCurrent().locale));
    return query === syllabusQuery ? result : undefined;
  });
  windows.handle(IPC_CHANNELS.openCourseWebsite, ([href]) => {
    const url = syllabusWebsite(href);
    if (!url) throw new Error("Invalid course website");
    return shell.openExternal(url);
  });
  windows.handle(IPC_CHANNELS.getImportedTimetables, (args) => {
    if (args.length) throw new Error("Invalid imported class tables request");
    return imports.read();
  });
  windows.handle(IPC_CHANNELS.getOwnNickname, async (args) => {
    if (args.length) throw new Error("Invalid own nickname request");
    const session = school.getSession();
    if (!session) return "";
    // Recheck the live session before returning (docs/agents/personal-caches.md): a read
    // started under a session that has since ended reports nothing.
    const nickname = await penPalPreferences.ownNickname(session.studentId,
      () => school.getSession() === session);
    return school.getSession() === session ? nickname : "";
  });
  windows.handle(IPC_CHANNELS.importTimetable, (args) => {
    const [code, nickname, replaceId] = args;
    if (args.length > 3 || (replaceId !== undefined && typeof replaceId !== "string") || typeof code !== "string" || code.length > 32768 ||
        typeof nickname !== "string" || !nickname.trim()) throw new Error("Invalid class table import");
    return imports.save(code, nickname.trim(), courseLanguage(localization.getCurrent().locale), replaceId);
  });
  windows.handle(IPC_CHANNELS.deleteImportedTimetable, (args) => {
    const [id] = args;
    if (args.length !== 1 || typeof id !== "string") throw new Error("Invalid imported classmate");
    return imports.delete(id);
  });
  windows.handle(IPC_CHANNELS.endPenPal, async (args) => {
    const [id] = args;
    const session = school.getSession();
    if (args.length !== 1 || typeof id !== "string" || !session || signingOut)
      throw new Error("Invalid pen pal removal");
    try {
      await penPals.end(id, {
        studentId: session.studentId, signal: AbortSignal.timeout(15_000),
        isCurrent: () => !signingOut && school.getSession() === session,
      });
    } catch (error) {
      if (isNetworkUnavailable(error) || !net.isOnline()) return "offline" as const;
      throw error;
    }
    void tigerSync.request();
  });
  windows.handle(IPC_CHANNELS.renameImportedTimetable, async (args) => {
    const [id, nickname] = args;
    if (args.length !== 2 || typeof id !== "string" || typeof nickname !== "string")
      throw new Error("Invalid imported classmate nickname");
    const session = school.getSession();
    const person = session ? (await imports.read()).find(entry => entry.id === id) : undefined;
    if (!session || !person) throw new Error("Invalid imported classmate nickname");
    if (person.penPal) {
      // Mac `saveNickname`: an empty field restores the default (backend name or student ID);
      // the rename is then recorded in the synced document (Mac `recordList` on edit).
      const display = nickname.trim() ? nickname.trim() : penPalDefaultNickname(person);
      // Editing the drawn list and recording it are one step against a sync adopting and
      // projecting a newer document: neither half may land between the other's halves.
      const renamed = await penPalPreferences.exclusive(async () => {
        const saved = await imports.rename(id, display);
        if (school.getSession() !== session) throw new Error("School session changed");
        // `recordList` re-reads the drawn list inside the store lock (see the store wiring).
        const recorded = await penPalPreferences.recordList(session.studentId,
          () => school.getSession() === session);
        return { saved, recorded };
      });
      if (renamed.recorded) void tigerSync.request();
      return renamed.saved;
    }
    // A share-code copy's rename stays on this device only (Mac: never in the document).
    if (!nickname.trim()) throw new Error("Invalid imported classmate nickname");
    return imports.rename(id, nickname.trim());
  });
  async function readOwnTimetable(session: SchoolSession, isCurrent = () => school.getSession() === session) {
    const snapshot = await courseSync.readTimetable(session, isCurrent);
    if (!isCurrent()) return;
    const own = await manualCourses.include(session, snapshot);
    if (isCurrent()) return own;
  }
  async function catalogBase(session: SchoolSession, semester: string) {
    const current = await courseSync.readTimetable(session, () => school.getSession() === session);
    if (!current || school.getSession() !== session) return;
    if (current.data.semester === semester) return { snapshot: current, historical: false };
    const historical = timetable.historicalSnapshot(session, semester);
    if (historical) return { snapshot: historical, historical: true };
  }
  windows.handle(IPC_CHANNELS.getCourseCatalog, async ([semester]) => {
    const session = school.getSession();
    if (!session || !isSemester(semester) || !await catalogBase(session, semester)) throw new Error("Invalid catalog term");
    return manualCourses.searchCatalog(session, semester, courseLanguage(localization.getCurrent().locale));
  });
  windows.handle(IPC_CHANNELS.deleteCourse, async ([semester, number]) => {
    const session = school.getSession();
    if (!session || !isSemester(semester) || typeof number !== "string" || !courseNumberPattern.test(number)) {
      throw new Error("Invalid course deletion");
    }
    const schoolTable = await timetable.readCached();
    const current = await readOwnTimetable(session);
    if (schoolTable?.data.semester !== semester || current?.data.semester !== semester || !current.data.courses.some(course => course.courseNo === number)) {
      throw new Error("Course is not on the current timetable");
    }
    const isCurrent = () => school.getSession() === session;
    const preferences = await syncSettings.read(session.studentId, isCurrent);
    const sync = syncEnabled(preferences.value, "sync_courses");
    const listedBySchool = schoolTable.data.courses.some(course => course.courseNo === number);
    await courseOverrides.update(session, isCurrent, courses => {
      const course = courses[courseOverrideKey(semester, number)];
      if (course) {
        delete course.ignoreAssignments;
        delete course.ignoreAssignmentsPendingAt;
      }
    });
    await manualCourses.hide(session, semester, number, listedBySchool, sync);
    if (!isCurrent()) throw new Error("School session changed");
    windows.broadcast(IPC_CHANNELS.coursesSynced);
    if (sync) void tigerSync.request();
  });
  windows.handle(IPC_CHANNELS.setCatalogCourseAdded, async ([semester, number, added]) => {
    const session = school.getSession();
    if (!session || !isSemester(semester) || typeof number !== "string" || !courseNumberPattern.test(number) ||
        typeof added !== "boolean") throw new Error("Invalid catalog addition");
    const preferences = await syncSettings.read(session.studentId, () => school.getSession() === session);
    const sync = syncEnabled(preferences.value, "sync_courses");
    const base = await catalogBase(session, semester);
    if (!base || (base.historical && !added)) throw new Error("Invalid catalog term");
    const conflict = await manualCourses.setAdded(session, semester, number, added, sync, base.snapshot.data.courses);
    if (conflict) return conflict;
    if (sync) void tigerSync.request();
    const snapshot = await manualCourses.include(session, base.snapshot);
    if (!snapshot || snapshot.data.semester !== semester) throw new Error("Timetable changed");
    const colored = await withCourseColors(session, snapshot);
    if (!colored) throw new Error("Timetable changed");
    return colored;
  });
  windows.handle(IPC_CHANNELS.getCachedTimetable, async (args) => {
    if (args.length !== 0) throw new Error("Invalid timetable cache request");
    const session = school.getSession();
    if (!session) return undefined;
    const result = await readOwnTimetable(session);
    return result && withCourseColors(session, result);
  });
  windows.handle(IPC_CHANNELS.getCourseOverrides, (args) => {
    if (args.length !== 0) throw new Error("Invalid course overrides request");
    return courseOverrides.read();
  });
  windows.handle(IPC_CHANNELS.reassignCourseColors, async (args) => {
    if (args.length) throw new Error("Invalid color reassignment request");
    const session = school.getSession();
    if (!session) return;
    const snapshot = await readOwnTimetable(session);
    if (!snapshot || school.getSession() !== session) return;
    const { semester } = snapshot.data;
    const colors = resetCourseColors(snapshot.data, await assignments.courseIds(session));
    await courseOverrides.update(session, () => school.getSession() === session, overrides => {
      const editedAt = new Date().toISOString();
      for (const [courseNo, value] of Object.entries(colors)) {
        const course = overrides[courseOverrideKey(semester, courseNo)] ??= { names: {} };
        course.reassignedColor = value;
        course.color = { value, editedAt };
      }
    });
    if (school.getSession() !== session) return;
    windows.broadcast(IPC_CHANNELS.coursesSynced);
    void tigerSync.request();
  });
  windows.handle(IPC_CHANNELS.saveCourseOverride, async (args) => {
    const [semester, courseNo, edit] = args;
    const session = school.getSession();
    if (args.length !== 3 || !session || !isSemester(semester) || typeof courseNo !== "string" ||
        !courseNumberPattern.test(courseNo) || !isCourseOverrideEdit(edit)) {
      throw new Error("Invalid course override request");
    }
    const saved = await courseOverrides.save(semester, courseNo, courseLanguage(localization.getCurrent().locale), edit,
      async () => {
        const current = await readOwnTimetable(session);
        if (current?.data.semester === semester) return current;
        return edit.name === undefined && edit.ignoreAssignments === undefined
          ? manualCourses.include(session, timetable.historicalSnapshot(session, semester)) : undefined;
      });
    if (school.getSession() !== session) throw new Error("School session changed");
    void tigerSync.request();
    return saved;
  });
  windows.handle(IPC_CHANNELS.getAssignmentPersonalMarks, async (args) => {
    const session = school.getSession();
    if (args.length !== 0 || !session) throw new Error("Invalid assignment personal marks request");
    const marks = await assignmentPersonalMarks.read(session.studentId, () => school.getSession() === session);
    if (school.getSession() !== session) throw new Error("School session changed");
    return marks;
  });
  windows.handle(IPC_CHANNELS.setAssignmentPersonalMark, async (args) => {
    const [id, mark] = args;
    const session = school.getSession();
    if (args.length !== 2 || !session || typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0 ||
        (mark !== null && !isAssignmentPersonalMark(mark))) {
      throw new Error("Invalid assignment personal mark update");
    }
    const assignment = await assignments.findWithSemester(id, session);
    if (!assignment) throw new Error("Assignment unavailable");
    if (isAssignmentComplete(assignment.item)) throw new Error("Assignment already complete");
    const semester = assignment.semester ?? await teachingTerms.current();
    if (school.getSession() !== session) throw new Error("School session changed");
    const overrides = await courseOverrides.read();
    if (overrides[courseOverrideKey(semester, assignment.item.courseNo)]?.ignoreAssignments === true) {
      throw new Error("Course assignments are ignored");
    }
    await assignmentPersonalMarks.set(session.studentId, id, mark, () => school.getSession() === session);
    if (school.getSession() !== session) throw new Error("School session changed");
    tigerSync.notifyAssignmentMarks();
    void tigerSync.request();
  });
}
