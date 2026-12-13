export const weekdays = ["M", "T", "W", "R", "F", "S", "U"] as const;
export type Weekday = (typeof weekdays)[number];

export const periods = {
  "1": ["08:10", "09:00"],
  "2": ["09:10", "10:00"],
  "3": ["10:20", "11:10"],
  "4": ["11:20", "12:10"],
  "5": ["12:20", "13:10"],
  "6": ["13:20", "14:10"],
  "7": ["14:20", "15:10"],
  "8": ["15:30", "16:20"],
  "9": ["16:30", "17:20"],
  "10": ["17:30", "18:20"],
  A: ["18:25", "19:15"],
  B: ["19:20", "20:10"],
  C: ["20:15", "21:05"],
  D: ["21:10", "22:00"],
} as const;

export interface ClassMeeting {
  weekday: Weekday;
  period: string;
  room: string;
}

export interface TimetableCourse {
  courseNo: string;
  schoolName: string;
  instructor?: string;
  meetings: ClassMeeting[];
  enrollment?: CourseEnrollment;
}

export interface CourseEnrollment {
  dimension: string;
  allYear: string;
  requireOption: string;
  credits: number;
  enrolledCount?: number;
  maxCount?: number;
}

export interface CatalogConflict {
  weekday: Weekday;
  period: string;
  existing: string[];
}

export interface CatalogCourse extends TimetableCourse {
  instructor: string;
  credits: string;
  department: string;
  dimension: string;
  intensive: boolean;
  alliance: boolean;
  englishTaught: boolean;
  alternateName?: string;
  alternateInstructor?: string;
}

export interface Timetable {
  semester: string;
  courses: TimetableCourse[];
}

export interface ImportedTimetable {
  id: string;
  studentId: string;
  nickname: string;
  terms: Timetable[];
}

export interface CachedTimetable {
  data: Timetable;
  lastUpdatedAt: string;
  courseColors?: Record<string, string>;
}

export type TimetableRefresh =
  | { status: "updated"; snapshot: CachedTimetable }
  /** `sign-in-failed` pauses the refresh and keeps the previous timetable and source status. */
  | { status: "offline" | "session-expired" | "sign-in-failed" | "unavailable" };

export function isWeekday(value: unknown): value is Weekday {
  return weekdays.some((day) => day === value);
}
