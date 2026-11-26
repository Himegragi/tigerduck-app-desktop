export type CourseLanguage = "en" | "zh";

export function courseLanguage(locale: string): CourseLanguage {
  return locale.startsWith("zh") ? "zh" : "en";
}

export const courseDisplayNameLimit = 200;

export interface CourseOverrideField {
  value: string | null;
  editedAt: string;
}

export interface CourseOverride {
  names: Partial<Record<CourseLanguage, CourseOverrideField>>;
}

export type CourseOverrides = Record<string, CourseOverride>;

export function courseOverrideKey(semester: string, courseNo: string): string {
  return `client:${semester.replaceAll(" ", "").toUpperCase()}:${courseNo}`;
}
