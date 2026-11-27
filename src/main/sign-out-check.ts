import { ipcMain } from "electron";
import { IPC_CHANNELS } from "../shared/desktop-api";
import { syncEnabled, type TigerSyncCategory } from "../shared/tigersync";
import type { AssignmentPersonalMarkStore } from "./assignments/assignment-personal-marks";
import type { DesktopWindows } from "./desktop-windows";
import type { SchoolLogin } from "./school/school-login";
import type { LocalCourseOverrides } from "./timetable/course-overrides";
import type { AssignmentMarkSync } from "./tigersync/assignment-marks";
import type { CourseSync } from "./tigersync/courses";
import type { TigerSyncSettings } from "./tigersync/settings";

/** Which kinds of personal data this device holds for the signed-in student. Mac: `SignOutData`. */
export interface HeldSignOutData {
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
  const kept = state.switchedOn.filter((category) =>
    state.synced.includes(category) && !state.pendingChecks.includes(category));
  const needed: Array<[boolean, TigerSyncCategory[]]> = [
    [held.courseNames, ["sync_course_names"]],
    [held.courseColors, ["sync_course_colors"]],
    [held.assignmentMarks, ["sync_assignments"]],
    [held.ignoredCourses, ["sync_assignments", "sync_courses"]],
  ];
  return state.unsent || needed.some(([isHeld, categories]) =>
    isHeld && !categories.every((category) => kept.includes(category)));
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
    private readonly markSync: AssignmentMarkSync,
  ) {}

  async deletesUnsyncedData(): Promise<boolean> {
    const session = this.school.getSession();
    if (!session) return false;
    const isCurrent = () => this.school.getSession() === session;
    try {
      const [{ value: preferences, reenabled }, courses, coursesSynced, markState] = await Promise.all([
        this.settings.read(session.studentId, isCurrent),
        this.overrides.read(),
        this.courseSync.syncedOnce(session, isCurrent),
        this.marks.readState(session.studentId, isCurrent),
      ]);
      if (!isCurrent()) return false;
      const switchedOn = categories.filter((category) => syncEnabled(preferences, category));
      const names = Object.values(courses).flatMap((course) => Object.values(course.names));
      const colors = Object.values(courses).flatMap((course) => course.color ? [course.color] : []);
      // An edit in a category TigerSync does not sync is never sent, so it counts only as held data.
      const unsent = (category: TigerSyncCategory, edits: boolean) => edits && switchedOn.includes(category);
      return signOutDeletesUnsyncedData({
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
        unsent: unsent("sync_course_names", names.some(({ synced }) => !synced)) ||
          unsent("sync_course_colors", colors.some(({ synced }) => !synced)) ||
          unsent("sync_assignments", Object.keys(markState.pending).length > 0),
      });
    } catch {
      // A check that cannot read the data must not let the sign-out delete it without asking.
      return isCurrent();
    }
  }
}

export function registerSignOutCheckIpc(windows: DesktopWindows, check: SignOutCheck) {
  ipcMain.handle(IPC_CHANNELS.deletesUnsyncedData, (event, ...args: unknown[]) => {
    if (!windows.isDesktopRequest(event)) throw new Error("Invalid desktop request sender");
    if (args.length !== 0) throw new Error("Invalid sign-out check request");
    return check.deletesUnsyncedData();
  });
}
