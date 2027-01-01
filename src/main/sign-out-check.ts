import type { BackendEndpointChangeNote } from "../shared/backend-endpoint";
import { IPC_CHANNELS } from "../shared/desktop-api";
import { syncEnabled, type TigerSyncCategory } from "../shared/tigersync";
import type { AssignmentPersonalMarkStore } from "./assignments/assignment-personal-marks";
import type { DesktopWindows } from "./desktop-windows";
import type { SchoolLogin } from "./school/school-login";
import type { ManualCourses } from "./timetable/manual-courses";
import type { LocalCourseOverrides } from "./timetable/course-overrides";
import type { AssignmentMarkSync } from "./tigersync/assignment-marks";
import type { CourseSync } from "./tigersync/courses";
import type { PenPalPreferencesStore } from "./tigersync/pen-pals-document";
import type { ScheduleDisplayStore } from "./tigersync/schedule-display";
import type { TigerSyncSettings } from "./tigersync/settings";

/** Which kinds of personal data this device holds for the signed-in student. Mac: `SignOutData`. */
export interface HeldSignOutData {
  courses: boolean;
  courseNames: boolean;
  courseColors: boolean;
  assignmentMarks: boolean;
  ignoredCourses: boolean;
}

export interface SignOutSyncState {
  /** The categories TigerSync syncs now, from the student's TigerSync switches. */
  switchedOn: readonly TigerSyncCategory[];
  /** The categories TigerSync has synced at least once. */
  synced: readonly TigerSyncCategory[];
  /** The categories waiting for a conflict check or answer, whose data the server may not hold. */
  pendingChecks: readonly TigerSyncCategory[];
  /** Whether an edit is still waiting to be sent to TigerSync. */
  unsent: boolean;
}

/**
 * Mac: `SignOutCheck.signOutDeletesUnsyncedData`. Signing out deletes the student's data on this
 * device, so it loses data unless every kind held is in a category TigerSync keeps.
 */
export function signOutDeletesUnsyncedData(held: HeldSignOutData, state: SignOutSyncState) {
  const kept = keptCategories(state);
  return state.unsent || categoriesNeeded(held).some(([isHeld, categories]) =>
    isHeld && !categories.every((category) => kept.includes(category)));
}

/**
 * Mac: `SignOutCheck.signOutLeavesSyncedData`. Moving to another backend leaves behind the data
 * TigerSync holds on this one: some kind of data held here is in categories TigerSync keeps.
 */
export function signOutLeavesSyncedData(held: HeldSignOutData, state: SignOutSyncState) {
  const kept = keptCategories(state);
  return categoriesNeeded(held).some(([isHeld, categories]) =>
    isHeld && categories.every((category) => kept.includes(category)));
}

/** The categories whose data TigerSync holds: switched on, synced at least once, no check pending. */
function keptCategories(state: SignOutSyncState) {
  return state.switchedOn.filter((category) =>
    state.synced.includes(category) && !state.pendingChecks.includes(category));
}

/** Each kind of data, whether it is held, and every category TigerSync needs to keep it. */
function categoriesNeeded(held: HeldSignOutData): Array<[boolean, TigerSyncCategory[]]> {
  return [
    [held.courses, ["sync_courses"]],
    [held.courseNames, ["sync_course_names"]],
    [held.courseColors, ["sync_course_colors"]],
    [held.assignmentMarks, ["sync_assignments"]],
    [held.ignoredCourses, ["sync_assignments", "sync_courses"]],
  ];
}

const categories: readonly TigerSyncCategory[] = ["sync_courses", "sync_course_names", "sync_course_colors", "sync_assignments"];

/**
 * Answers whether signing out now would delete data not synced with TigerSync. Signing out, signing
 * in as another student and changing the API address all ask it before deleting the account's data.
 */
export class SignOutCheck {
  constructor(
    private readonly school: SchoolLogin,
    private readonly settings: TigerSyncSettings,
    private readonly overrides: LocalCourseOverrides,
    private readonly courseSync: CourseSync,
    private readonly marks: AssignmentPersonalMarkStore,
    private readonly manual: ManualCourses,
    private readonly markSync: AssignmentMarkSync,
    private readonly scheduleDisplay?: ScheduleDisplayStore,
    private readonly penPalPreferences?: PenPalPreferencesStore,
  ) {}

  async deletesUnsyncedData(): Promise<boolean> {
    const data = await this.read();
    return data === "unknown" || (data !== undefined && signOutDeletesUnsyncedData(...data));
  }

  /**
   * Mac: `EndpointChangeSignOut.notes`. What the sign-out that comes with moving to another backend
   * would do to the signed-in student's TigerSync data.
   */
  async endpointChangeNotes(): Promise<BackendEndpointChangeNote[]> {
    const data = await this.read();
    if (data === undefined) return [];
    if (data === "unknown") return ["unsynced-data-deleted"];
    return [
      ...signOutDeletesUnsyncedData(...data) ? ["unsynced-data-deleted" as const] : [],
      ...signOutLeavesSyncedData(...data) ? ["synced-data-stays" as const] : [],
    ];
  }

  /**
   * The data held for the signed-in student and its TigerSync state; undefined when nobody is signed
   * in (or the student changed meanwhile), "unknown" when the data cannot be read.
   */
  private async read(): Promise<[HeldSignOutData, SignOutSyncState] | "unknown" | undefined> {
    const session = this.school.getSession();
    if (!session) return undefined;
    const isCurrent = () => this.school.getSession() === session;
    try {
      const [{ value: preferences, reenabled }, courses, coursesSynced, markState, manual] = await Promise.all([
        this.settings.read(session.studentId, isCurrent),
        this.overrides.read(),
        this.courseSync.syncedOnce(session, isCurrent),
        this.marks.readState(session.studentId, isCurrent),
        this.manual.signOutState(session),
      ]);
      if (!isCurrent()) return undefined;
      const switchedOn = categories.filter((category) => syncEnabled(preferences, category));
      const names = Object.values(courses).flatMap((course) => Object.values(course.names));
      const colors = Object.values(courses).flatMap((course) => course.color ? [course.color] : []);
      // An edit in a category TigerSync does not sync is never sent, so it counts only as held data.
      const unsent = (category: TigerSyncCategory, edits: boolean) => edits && switchedOn.includes(category);
      return [{
        courses: manual.held,
        courseNames: names.some(({ value }) => value),
        courseColors: colors.some(({ value }) => value),
        assignmentMarks: Object.keys(markState.marks).length > 0,
        ignoredCourses: Object.values(courses).some((course) => course.ignoreAssignments),
      }, {
        switchedOn,
        synced: [...coursesSynced, ...markState.revision === undefined ? [] : ["sync_assignments" as const]],
        pendingChecks: [
          ...reenabled,
          ...this.courseSync.conflict(session)?.categories ?? [],
          ...this.markSync.conflict(session) ? ["sync_assignments" as const] : [],
        ],
        // Mac: `SignOutCheck` also counts `schedule_display` and `pen_pals` changes not yet sent.
        unsent: manual.unsent || await this.scheduleDisplay?.unsentFor(session.studentId).catch(() => true) ||
          await this.penPalPreferences?.unsentFor(session.studentId).catch(() => true) || unsent("sync_courses", Object.values(courses).some(course => !!course.ignoreAssignmentsPendingAt)) ||
          unsent("sync_course_names", names.some(({ synced }) => !synced)) ||
          unsent("sync_course_colors", colors.some(({ synced }) => !synced)) ||
          unsent("sync_assignments", Object.keys(markState.pending).length > 0 || !!markState.localOnly?.length),
      }];
    } catch {
      // A check that cannot read the data must not let the sign-out delete it without asking.
      return isCurrent() ? "unknown" : undefined;
    }
  }
}

export function registerSignOutCheckIpc(windows: DesktopWindows, check: SignOutCheck) {
  windows.handle(IPC_CHANNELS.deletesUnsyncedData, (args) => {
    if (args.length !== 0) throw new Error("Invalid sign-out check request");
    return check.deletesUnsyncedData();
  });
}
