export type CourseLanguage = "en" | "zh";

export function courseLanguage(locale: string): CourseLanguage {
  return ["zh", "yue"].includes(new Intl.Locale(locale).language) ? "zh" : "en";
}

export const courseDisplayNameLimit = 200;

export interface CourseOverrideField {
  value: string | null;
  editedAt: string;
  synced?: true;
}

export interface CourseOverride {
  // New edits use one name across languages, backed by its existing TigerSync locale.
  nameLocale?: CourseLanguage;
  names: Partial<Record<CourseLanguage, CourseOverrideField>>;
  color?: CourseOverrideField;
  reassignedColor?: string;
  ignoreAssignments?: boolean;
  ignoreAssignmentsPendingAt?: string;
}

// Legacy fields are independently editable on TigerSync. Prefer the latest live alias,
// with English as a stable tie-breaker for snapshots without per-locale clocks.
export function courseNameLocale(course: CourseOverride | undefined, fallback: CourseLanguage): CourseLanguage {
  if (course?.nameLocale) return course.nameLocale;
  const { en, zh } = course?.names ?? {};
  if (!en?.value) return zh?.value ? "zh" : fallback;
  if (!zh?.value) return "en";
  return Date.parse(zh.editedAt) > Date.parse(en.editedAt) ? "zh" : "en";
}

export function customCourseName(course: CourseOverride | undefined, language: CourseLanguage) {
  return course?.names[courseNameLocale(course, language)]?.value ?? null;
}

export interface CourseOverrideEdit {
  ignoreAssignments?: boolean;
  name?: string | null;
  color?: string | null;
}

export type CourseOverrides = Record<string, CourseOverride>;

export function courseOverrideKey(semester: string, courseNo: string): string {
  return `client:${semester.replaceAll(" ", "").toUpperCase()}:${courseNo}`;
}
