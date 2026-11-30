import { isWeekday, type ClassMeeting, type Timetable, type TimetableCourse } from "../../shared/timetable";
import { courseNumberPattern, isRecord, isSemester } from "./course-selection";

export interface OwnedTimetable {
  owner: string;
  timetable: Timetable;
}

function isMeeting(value: unknown): value is ClassMeeting {
  return typeof value === "object" && value !== null &&
    "weekday" in value && isWeekday(value.weekday) &&
    "period" in value && typeof value.period === "string" && value.period.length > 0 &&
    "room" in value && typeof value.room === "string";
}

export function isCourse(value: unknown): value is TimetableCourse {
  return typeof value === "object" && value !== null &&
    "courseNo" in value && typeof value.courseNo === "string" && courseNumberPattern.test(value.courseNo) &&
    "schoolName" in value && typeof value.schoolName === "string" && Boolean(value.schoolName.trim()) &&
    (!("instructor" in value) || typeof value.instructor === "string") &&
    (!("enrollment" in value) || isEnrollment(value.enrollment)) &&
    "meetings" in value && Array.isArray(value.meetings) && value.meetings.every(isMeeting);
}

function isEnrollment(value: unknown) {
  return isRecord(value) && typeof value.dimension === "string" &&
    typeof value.allYear === "string" && typeof value.requireOption === "string" &&
    Number.isFinite(value.credits) && ((value.enrolledCount === undefined && value.maxCount === undefined) ||
      (Number.isFinite(value.enrolledCount) && Number.isFinite(value.maxCount)));
}

function isTimetable(value: unknown): value is Timetable {
  return typeof value === "object" && value !== null &&
    "semester" in value && isSemester(value.semester) &&
    "courses" in value && Array.isArray(value.courses) && value.courses.every(isCourse);
}

export function isOwnedTimetable(value: unknown): value is OwnedTimetable {
  return typeof value === "object" && value !== null &&
    "owner" in value && typeof value.owner === "string" && /^[a-f\d]{64}$/.test(value.owner) &&
    "timetable" in value && isTimetable(value.timetable);
}

export interface HistoricalRosters {
  owner: string;
  terms: Record<string, string[]>;
}

export function isHistoricalRosters(value: unknown): value is HistoricalRosters {
  return isRecord(value) && typeof value.owner === "string" && isRecord(value.terms) &&
    Object.entries(value.terms).every(([semester, numbers]) => isSemester(semester) &&
      Array.isArray(numbers) && numbers.every(number => typeof number === "string" && courseNumberPattern.test(number)));
}
