export interface MoodleActivity {
  module: string;
  cmid: number;
}

export function isMoodleActivity(value: unknown): value is MoodleActivity {
  return typeof value === "object" && value !== null &&
    "module" in value && typeof value.module === "string" && /^[a-z0-9_]+$/.test(value.module) &&
    "cmid" in value && typeof value.cmid === "number" && Number.isSafeInteger(value.cmid) && value.cmid > 0;
}

export interface MoodleGrade {
  id: number;
  name: string;
  grade: string;
  maximum?: number;
  feedback?: string;
  activity?: MoodleActivity;
}

export interface MoodleGradeReport {
  items: MoodleGrade[];
  total?: MoodleGrade;
}
