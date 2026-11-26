import { app, ipcMain, net, shell, type WebContents } from "electron";
import { join } from "node:path";
import { isAssignmentPersonalMark } from "../shared/assignment-personal-marks";
import type { AssignmentRefresh } from "../shared/assignments";
import type { BulletinDetail, BulletinListResult, BulletinPage } from "../shared/bulletins";
import type { CalendarRefreshResult } from "../shared/calendar";
import { courseLanguage } from "../shared/course-overrides";
import { IPC_CHANNELS } from "../shared/desktop-api";
import { syncEnabled, tigerSyncSwitches, type TigerSyncPreferences } from "../shared/tigersync";
import { AssignmentAttachments } from "./assignments/assignment-attachments";
import { assignmentPersonalMarksPath, AssignmentPersonalMarkStore, isSavedAssignmentPersonalMarks } from "./assignments/assignment-personal-marks";
import { Assignments } from "./assignments/assignments";
import { BackendSession } from "./backend-session";
import { BulletinCache } from "./bulletin-cache";
import { BulletinClient, isBulletinId, type FetchedBulletinDetail } from "./bulletin-client";
import { BulletinReadState } from "./bulletin-read-state";
import { CalendarCache, isCalendarEvents } from "./calendar/calendar-cache";
import { CalendarClient } from "./calendar/calendar-client";
import type { AppLocalization } from "./localization";
import { readTestNetworkEndpoints, schoolSourceUrl } from "./network-endpoints";
import { isNetworkUnavailable } from "./network-unavailable";
import { PersonalCaches } from "./personal-caches";
import { rendererUrl } from "./renderer-session";
import { moodleOrigin } from "./school/school-http";
import { SchoolLogin } from "./school/school-login";
import { CourseChangesFeed } from "./timetable/course-changes";
import { isCourseOverrideEdit, isOwnedCourseOverrides, LocalCourseOverrides } from "./timetable/course-overrides";
import { courseNumberPattern, isRecord, isSemester } from "./timetable/course-selection";
import { SchoolTimetable } from "./timetable/timetable";
import { isOwnedTimetable } from "./timetable/timetable-cache";
import { AssignmentMarkSync } from "./tigersync/assignment-marks";
import { TigerSyncClient } from "./tigersync/client";
import { CourseSync, isCourseProgress } from "./tigersync/courses";
import { isTigerSyncPreferences, TigerSyncSettings } from "./tigersync/settings";

export async function registerDesktopIpc(contents: WebContents, localization: AppLocalization) {
  const endpoints = readTestNetworkEndpoints();
  const userData = app.getPath("userData");
  const bulletins = new BulletinClient(endpoints.backend);
  const bulletinCache = new BulletinCache(join(userData, "feature-cache", "bulletins"));
  const personalCaches = new PersonalCaches(userData);
  await personalCaches.migratePreviousLayout();
  const school = new SchoolLogin(userData, endpoints.school);
  const calendar = new CalendarCache(
    personalCaches.register("calendar.json", isCalendarEvents),
    new CalendarClient(endpoints),
    school,
  );
  const backend = new BackendSession(userData, app.getVersion(), endpoints.backend);
  const restoringSchool = school.restore().then((session) => {
    if (session && school.getSession() === session) {
      void backend.resume({ studentId: session.studentId, moodleToken: session.connection.moodleToken });
    }
  });
  const assignments = new Assignments(personalCaches, school, endpoints);
  const assignmentAttachments = new AssignmentAttachments(personalCaches, endpoints.school);
  const cacheDirectory = join(userData, "feature-cache");
  const courseChanges = new CourseChangesFeed(cacheDirectory, endpoints.backend);
  const timetableCache = personalCaches.register("timetable/current.json", isOwnedTimetable);
  const timetable = new SchoolTimetable(school, timetableCache, cacheDirectory, endpoints);
  const courseOverrides = new LocalCourseOverrides(school, timetable,
    personalCaches.register("timetable/course-overrides.json", isOwnedCourseOverrides));
  const syncClient = new TigerSyncClient(backend, endpoints.backend);
  const syncSettings = new TigerSyncSettings(personalCaches.register("tigersync/preferences.json", isTigerSyncPreferences));
  const courseSync = new CourseSync(syncClient, timetable, courseOverrides,
    personalCaches.register("tigersync/courses.json", isCourseProgress));
  const bulletinSources = new Map<number, string>();
  const bulletinReadState = new BulletinReadState(join(userData, "bulletin-read-ids.json"));
  const assignmentPersonalMarks = new AssignmentPersonalMarkStore(
    personalCaches.register(assignmentPersonalMarksPath, isSavedAssignmentPersonalMarks),
  );
  const assignmentMarkSync = new AssignmentMarkSync(syncClient, assignments, assignmentPersonalMarks);
  function notifyAssignmentMarks() {
    if (!contents.isDestroyed()) contents.send(IPC_CHANNELS.assignmentMarksSynced);
  }
  let signingOut: Promise<void> | undefined;
  let activeSync: AbortController | undefined;
  let syncRequested = false;
  let writingSyncPreferences = false;
  let reported: { session: NonNullable<ReturnType<SchoolLogin["getSession"]>>; value: string } | undefined;

  async function requestTigerSync() {
    if (signingOut || writingSyncPreferences || contents.isDestroyed()) return;
    if (activeSync) {
      syncRequested = true;
      return;
    }
    const session = school.getSession();
    if (!session || !net.isOnline()) return;
    const pass = new AbortController();
    activeSync = pass;
    const account = { studentId: session.studentId, signal: pass.signal };
    try {
      const { value: preferences, reenabled } = await syncSettings.read(session.studentId);
      const value = JSON.stringify(preferences);
      if (reported?.session !== session || reported.value !== value) {
        try {
          await syncClient.request(account, (id) => `/devices/${encodeURIComponent(id)}/preferences`, {
            method: "PATCH", body: () => preferences,
          });
          reported = { session, value };
        } catch {
          // Retry the device preferences on a later pass.
        }
      }
      pass.signal.throwIfAborted();
      const finishChecks = (checked: typeof reenabled) => syncSettings.finishChecks(session.studentId, checked,
        () => !pass.signal.aborted && session === school.getSession());
      const courses = courseSync.sync(session, account, preferences, () => {
        if (!contents.isDestroyed()) contents.send(IPC_CHANNELS.coursesSynced);
      }, reenabled, finishChecks);
      const marks = syncEnabled(preferences, "sync_assignments")
        ? assignmentMarkSync.sync(session, account, notifyAssignmentMarks, reenabled, finishChecks) : undefined;
      await Promise.allSettled([courses, marks]);
    } catch {
      // Local school data and pending edits stay usable when TigerSync is unavailable.
    } finally {
      activeSync = undefined;
      if (syncRequested) {
        syncRequested = false;
        void requestTigerSync();
      }
    }
  }

  const syncTimer = setInterval(() => void requestTigerSync(), 60_000);
  syncTimer.unref();
  contents.on("focus", () => void requestTigerSync());
  contents.once("destroyed", () => {
    clearInterval(syncTimer);
    activeSync?.abort();
    courseSync.clear();
    assignmentMarkSync.resetConflict();
  });

  async function clearAccount() {
    activeSync?.abort();
    courseSync.clear();
    assignmentMarkSync.resetConflict();
    syncRequested = false;
    reported = undefined;
    const outcomes = await Promise.allSettled([
      school.signOut(),
      personalCaches.clear(),
      bulletinReadState.clear(),
      backend.signOut(),
    ]);
    if (outcomes.some((outcome) => outcome.status === "rejected")) {
      throw new Error("Unable to clear local account data");
    }
  }

  function handle<T>(channel: string, operation: (...args: unknown[]) => T) {
    ipcMain.handle(channel, (event, ...args: unknown[]) => {
      const { sender, senderFrame } = event;
      if (sender !== contents || !senderFrame || senderFrame !== contents.mainFrame ||
          senderFrame.url !== rendererUrl) {
        throw new Error("Invalid desktop request sender");
      }
      return operation(...args);
    });
  }

  handle(IPC_CHANNELS.getAppVersion, (...args) => {
    if (args.length !== 0) throw new Error("Invalid app version request");
    return app.getVersion();
  });
  handle(IPC_CHANNELS.getLocalization, (...args) => {
    if (args.length !== 0) throw new Error("Invalid localization request");
    return localization.getCurrent();
  });
  handle(IPC_CHANNELS.setAppLanguage, (...args) => {
    if (args.length !== 1) throw new Error("Invalid app language request");
    return localization.setLanguage(args[0]);
  });
  handle(IPC_CHANNELS.getCachedBulletinList, (...args) => {
    if (args.length !== 0) throw new Error("Invalid cached bulletin list request");
    return bulletinCache.readList();
  });
  handle(IPC_CHANNELS.listBulletins, async (...args): Promise<BulletinListResult> => {
    const [cursor] = args;
    if (args.length !== 1 || (cursor !== null && !isBulletinId(cursor))) {
      throw new Error("Invalid bulletin list request");
    }
    if (!net.isOnline()) return { ok: false, reason: "offline" };
    let page: BulletinPage;
    try {
      page = await bulletins.list(cursor);
    } catch (error) {
      return { ok: false, reason: isNetworkUnavailable(error) ? "offline" : "failed" };
    }
    const lastUpdatedAt = new Date().toISOString();
    await bulletinCache.recordPage(cursor, page, lastUpdatedAt);
    return { ok: true, data: page, lastUpdatedAt };
  });
  handle(IPC_CHANNELS.getBulletinTaxonomy, async (...args) => {
    if (args.length !== 0) throw new Error("Invalid bulletin taxonomy request");
    try {
      const taxonomy = await bulletins.taxonomy();
      await bulletinCache.recordTaxonomy(taxonomy);
      return taxonomy;
    } catch (error) {
      const cached = await bulletinCache.readTaxonomy();
      if (cached) return cached;
      throw error;
    }
  });
  function toDesktopDetail({ sourceUrl, ...detail }: FetchedBulletinDetail): BulletinDetail {
    const source = schoolSourceUrl(sourceUrl, endpoints.school);
    if (source) bulletinSources.set(detail.id, source);
    else bulletinSources.delete(detail.id);
    return { ...detail, hasSource: source !== undefined };
  }

  handle(IPC_CHANNELS.getCachedBulletin, async (...args) => {
    if (args.length !== 1 || !isBulletinId(args[0])) throw new Error("Invalid cached bulletin detail request");
    const detail = await bulletinCache.readDetail(args[0]);
    return detail && toDesktopDetail(detail);
  });
  handle(IPC_CHANNELS.getBulletin, async (...args) => {
    if (args.length !== 1 || !isBulletinId(args[0])) throw new Error("Invalid bulletin detail request");
    const detail = await bulletins.detail(args[0]);
    await bulletinCache.recordDetail(detail);
    return toDesktopDetail(detail);
  });
  handle(IPC_CHANNELS.openBulletinSource, (...args) => {
    if (args.length !== 1 || !isBulletinId(args[0])) throw new Error("Invalid bulletin source request");
    const source = bulletinSources.get(args[0]);
    if (!source) throw new Error("No school source URL for bulletin");
    return shell.openExternal(source);
  });
  handle(IPC_CHANNELS.getReadBulletinIds, (...args) => {
    if (args.length !== 0) throw new Error("Invalid bulletin read state request");
    if (signingOut) return [];
    return bulletinReadState.getReadIds();
  });
  handle(IPC_CHANNELS.setBulletinsRead, (...args) => {
    const [ids, isRead] = args;
    if (args.length !== 2 || !Array.isArray(ids) || !ids.every(isBulletinId) || typeof isRead !== "boolean") {
      throw new Error("Invalid bulletin read state update");
    }
    if (signingOut) return [];
    return bulletinReadState.setRead(ids, isRead);
  });
  handle(IPC_CHANNELS.signInToSchool, async (...args) => {
    const [studentId, password] = args;
    if (args.length !== 2 ||
        typeof studentId !== "string" || !studentId.trim() || studentId.length > 128 ||
        typeof password !== "string" || !password || password.length > 4096) {
      throw new Error("Invalid school login request");
    }
    if (signingOut) return { ok: false, error: "school-unavailable" } as const;
    activeSync?.abort();
    const result = await school.signIn({ studentId, password });
    const session = school.getSession();
    if (!result.ok || !session) return result;
    const backendError = await backend.signIn({ studentId: session.studentId, moodleToken: session.connection.moodleToken });
    if (school.getSession() !== session) return { ok: false, error: "school-unavailable" } as const;
    return backendError ? { ...result, backendError } : result;
  });
  handle(IPC_CHANNELS.getSchoolStudentId, async (...args) => {
    if (args.length !== 0) throw new Error("Invalid school login status request");
    await restoringSchool;
    return school.getSession()?.studentId ?? null;
  });
  handle(IPC_CHANNELS.getCachedCalendar, (...args) => {
    if (args.length !== 0 || !school.getSession()) throw new Error("Invalid cached calendar request");
    return calendar.read();
  });
  handle(IPC_CHANNELS.refreshCalendar, (...args): Promise<CalendarRefreshResult> | CalendarRefreshResult => {
    if (args.length !== 0 || !school.getSession()) throw new Error("Invalid calendar refresh request");
    if (!net.isOnline()) return { ok: false, error: "offline" };
    return calendar.refresh();
  });
  handle(IPC_CHANNELS.getCachedAssignments, (...args) => {
    if (args.length !== 0) throw new Error("Invalid cached assignments request");
    return assignments.read();
  });
  handle(IPC_CHANNELS.refreshAssignments, async (...args): Promise<AssignmentRefresh> => {
    if (args.length !== 0) throw new Error("Invalid assignment refresh request");
    if (school.getSession() && !net.isOnline()) return { error: "unreachable" };
    const session = school.getSession();
    const result = await assignments.refresh();
    if (session === school.getSession()) void requestTigerSync();
    return result;
  });
  handle(IPC_CHANNELS.openAssignmentInMoodle, async (...args) => {
    const session = school.getSession();
    if (args.length !== 1 || !session) throw new Error("Invalid Moodle assignment request");
    const assignment = await assignments.find(args[0], session);
    if (!assignment || school.getSession() !== session) throw new Error("Assignment unavailable");
    const url = new URL("/mod/assign/view.php", endpoints.school ?? moodleOrigin);
    url.searchParams.set("id", String(assignment.cmid));
    await shell.openExternal(url.href);
  });
  handle(IPC_CHANNELS.openAssignmentAttachment, async (...args) => {
    const session = school.getSession();
    const [assignmentId, attachmentId] = args;
    if (args.length !== 2 || !session || typeof attachmentId !== "string") {
      throw new Error("Invalid assignment attachment request");
    }
    const assignment = await assignments.find(assignmentId, session);
    const attachment = assignment?.attachments?.find(({ id }) => id === attachmentId);
    if (!attachment) throw new Error("Attachment unavailable");
    try {
      await assignmentAttachments.open(attachment, session.connection.moodleToken.wstoken, () => school.getSession() === session);
    } catch {
      throw new Error("Attachment unavailable");
    }
  });
  handle(IPC_CHANNELS.signOut, (...args) => {
    if (args.length !== 0) throw new Error("Invalid sign-out request");
    if (signingOut) return signingOut;
    signingOut = clearAccount().finally(() => {
      signingOut = undefined;
    });
    return signingOut;
  });
  handle(IPC_CHANNELS.getTigerSyncPreferences, async (...args) => {
    const session = school.getSession();
    if (args.length !== 0 || !session) throw new Error("Invalid TigerSync preferences request");
    const { value } = await syncSettings.read(session.studentId);
    if (session !== school.getSession()) throw new Error("School session changed");
    return value;
  });
  handle(IPC_CHANNELS.setTigerSyncPreferences, async (...args) => {
    const [patch] = args;
    const session = school.getSession();
    if (args.length !== 1 || !session || signingOut || writingSyncPreferences || !isRecord(patch) ||
        Object.keys(patch).length === 0 || !Object.entries(patch).every(([key, value]) =>
          tigerSyncSwitches.some((field) => field === key) && typeof value === "boolean")) {
      throw new Error("Invalid TigerSync preferences update");
    }
    writingSyncPreferences = true;
    activeSync?.abort();
    courseSync.resetConflict();
    assignmentMarkSync.resetConflict();
    try {
      await syncSettings.change(session.studentId, patch as Partial<TigerSyncPreferences>, () => school.getSession() === session);
      if (school.getSession() !== session) throw new Error("School session changed");
      const { value } = await syncSettings.read(session.studentId);
      if (school.getSession() !== session) throw new Error("School session changed");
      return value;
    } finally {
      writingSyncPreferences = false;
      void requestTigerSync();
    }
  });
  handle(IPC_CHANNELS.getTigerSyncConflict, (...args) => {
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
  handle(IPC_CHANNELS.resolveTigerSyncConflict, (...args) => {
    const session = school.getSession();
    if (args.length !== 1 || typeof args[0] !== "boolean" || !session || signingOut || writingSyncPreferences) {
      throw new Error("Invalid TigerSync conflict answer");
    }
    courseSync.resolve(session, args[0]);
    assignmentMarkSync.resolve(session, args[0]);
    void requestTigerSync();
  });
  handle(IPC_CHANNELS.refreshTimetable, async (...args) => {
    if (args.length !== 0) throw new Error("Invalid timetable refresh request");
    const session = school.getSession();
    if (session && !net.isOnline()) return { status: "offline" } as const;
    const result = await timetable.refresh(courseLanguage(localization.getCurrent().locale));
    if (school.getSession() !== session) return { status: "unavailable" } as const;
    if (session && result.status === "updated") courseSync.noteSchoolRefresh(session, result.snapshot);
    const cached = session && result.status === "updated" ? await courseSync.readTimetable(session.studentId) : undefined;
    if (school.getSession() !== session) return { status: "unavailable" } as const;
    void requestTigerSync();
    return cached ? { status: "updated", snapshot: cached } as const : result;
  });
  handle(IPC_CHANNELS.getCachedCourseChanges, (...args) => {
    if (args.length !== 0) throw new Error("Invalid cached course changes request");
    return courseChanges.readCached();
  });
  handle(IPC_CHANNELS.refreshCourseChanges, (...args) => {
    if (args.length !== 0) throw new Error("Invalid course changes refresh request");
    return courseChanges.refresh();
  });
  handle(IPC_CHANNELS.getCachedTimetable, async (...args) => {
    if (args.length !== 0) throw new Error("Invalid timetable cache request");
    const session = school.getSession();
    if (!session) return undefined;
    const result = await courseSync.readTimetable(session.studentId);
    return school.getSession() === session ? result : undefined;
  });
  handle(IPC_CHANNELS.getCourseOverrides, (...args) => {
    if (args.length !== 0) throw new Error("Invalid course overrides request");
    return courseOverrides.read();
  });
  handle(IPC_CHANNELS.saveCourseOverride, async (...args) => {
    const [semester, courseNo, edit] = args;
    const session = school.getSession();
    if (args.length !== 3 || !session || !isSemester(semester) || typeof courseNo !== "string" ||
        !courseNumberPattern.test(courseNo) || !isCourseOverrideEdit(edit)) {
      throw new Error("Invalid course override request");
    }
    const saved = await courseOverrides.save(semester, courseNo, courseLanguage(localization.getCurrent().locale), edit,
      () => courseSync.readTimetable(session.studentId));
    void requestTigerSync();
    return saved;
  });
  handle(IPC_CHANNELS.getAssignmentPersonalMarks, async (...args) => {
    const session = school.getSession();
    if (args.length !== 0 || !session) throw new Error("Invalid assignment personal marks request");
    const marks = await assignmentPersonalMarks.read(session.studentId);
    if (school.getSession() !== session) throw new Error("School session changed");
    return marks;
  });
  handle(IPC_CHANNELS.setAssignmentPersonalMark, async (...args) => {
    const [id, mark] = args;
    const session = school.getSession();
    if (args.length !== 2 || !session || typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0 ||
        (mark !== null && !isAssignmentPersonalMark(mark))) {
      throw new Error("Invalid assignment personal mark update");
    }
    await assignmentPersonalMarks.set(session.studentId, id, mark);
    if (school.getSession() !== session) throw new Error("School session changed");
    notifyAssignmentMarks();
    void requestTigerSync();
  });
}
