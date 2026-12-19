import type { AssignmentPersonalMark } from "./assignment-personal-marks";

export const tigerSyncSwitches = ["cloud_sync_enabled", "sync_courses", "sync_course_names", "sync_course_colors", "sync_assignments"] as const;
export type TigerSyncSwitch = (typeof tigerSyncSwitches)[number];
export type TigerSyncCategory = Exclude<TigerSyncSwitch, "cloud_sync_enabled">;
export type TigerSyncPreferences = Record<TigerSyncSwitch, boolean>;
export interface TigerSyncConflict {
  categories: TigerSyncCategory[];
  localOnlyCourses: number;
  serverOnlyCourses: number;
}

/**
 * The switches whose turning off pauses pen pals, by the entry point that turns them (#218):
 * the TigerSync switch, Synced content as a whole, and All courses on its own. Like Mac's
 * `PenPalPausingSwitch`, plus the entry that names the whole content section.
 */
export type SyncOffSwitch = "tigerSync" | "syncedContent" | "courses";

export const defaultTigerSyncPreferences: TigerSyncPreferences = {
  cloud_sync_enabled: true,
  sync_courses: true,
  sync_course_names: true,
  sync_course_colors: true,
  sync_assignments: true,
};

/**
 * Whether TigerSync syncs `category` now. Like Mac, course colours follow All courses, while course
 * names and assignments sync on their own.
 */
export function syncEnabled(preferences: TigerSyncPreferences, category: TigerSyncCategory) {
  return preferences.cloud_sync_enabled && preferences[category] &&
    (category !== "sync_course_colors" || preferences.sync_courses);
}

/** One assignment whose personal mark differs between this device and the server. */
export interface AssignmentMarkConflictItem {
  id: number;
  title: string;
  local: AssignmentPersonalMark;
  server: AssignmentPersonalMark;
}
