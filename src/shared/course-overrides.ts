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
  names: Partial<Record<CourseLanguage, CourseOverrideField>>;
  color?: CourseOverrideField;
  reassignedColor?: string;
  ignoreAssignments?: boolean;
}

export interface CourseOverrideEdit {
  name?: string | null;
  color?: string | null;
}

export type CourseOverrides = Record<string, CourseOverride>;

export function courseOverrideKey(semester: string, courseNo: string): string {
  return `client:${semester.replaceAll(" ", "").toUpperCase()}:${courseNo}`;
}
