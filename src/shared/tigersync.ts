import type { AssignmentPersonalMark } from "./assignment-personal-marks";

export const tigerSyncSwitches = ["cloud_sync_enabled", "sync_courses", "sync_assignments"] as const;
export const tigerSyncFields = [...tigerSyncSwitches, "sync_course_names", "sync_course_colors"] as const;
export type TigerSyncSwitch = (typeof tigerSyncSwitches)[number];
export type TigerSyncCategory = Exclude<(typeof tigerSyncFields)[number], "cloud_sync_enabled">;
export type TigerSyncPreferences = Record<(typeof tigerSyncFields)[number], boolean>;
export interface TigerSyncConflict {
  categories: TigerSyncCategory[];
  localOnlyCourses: number;
  serverOnlyCourses: number;
}

/** Turning off either of these switches can pause pen pal sharing (#218). */
export type SyncOffSwitch = "tigerSync" | "courses";

export const defaultTigerSyncPreferences: TigerSyncPreferences = {
  cloud_sync_enabled: true,
  sync_courses: true,
  sync_course_names: true,
  sync_course_colors: true,
  sync_assignments: true,
};

/** Keep the legacy device preference fields in step with Class table. */
export function classTablePreferences(enabled: boolean) {
  return { sync_courses: enabled, sync_course_names: enabled, sync_course_colors: enabled };
}

export function syncEnabled(preferences: TigerSyncPreferences, category: TigerSyncCategory) {
  return preferences.cloud_sync_enabled && preferences[category] &&
    (category === "sync_assignments" || preferences.sync_courses);
}

/** One assignment whose personal mark differs between this device and the server. */
export interface AssignmentMarkConflictItem {
  id: number;
  title: string;
  local: AssignmentPersonalMark;
  server: AssignmentPersonalMark;
}
