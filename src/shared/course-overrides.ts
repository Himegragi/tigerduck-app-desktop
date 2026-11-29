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
  ignoreAssignments?: boolean;
  ignoreAssignmentsPendingAt?: string;
}

export function customCourseName(course: CourseOverride | undefined, language: CourseLanguage) {
  return course?.names[course.nameLocale ?? language]?.value ?? null;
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
