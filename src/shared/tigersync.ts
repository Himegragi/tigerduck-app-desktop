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

/** Pausing the class table suspends assignments without changing the saved choice. */
export function syncEnabled(preferences: TigerSyncPreferences, category: TigerSyncCategory) {
  return preferences.cloud_sync_enabled && preferences.sync_courses && preferences[category];
}
