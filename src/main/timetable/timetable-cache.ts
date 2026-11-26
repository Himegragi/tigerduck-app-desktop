import { createHash } from "node:crypto";
import { join } from "node:path";
import { isWeekday, type ClassMeeting, type Timetable, type TimetableCourse } from "../../shared/timetable";
import { LocalCache } from "../local-cache";
import { courseNumberPattern, isSemester } from "./course-selection";

function isMeeting(value: unknown): value is ClassMeeting {
  return typeof value === "object" && value !== null &&
    "weekday" in value && isWeekday(value.weekday) &&
    "period" in value && typeof value.period === "string" && value.period.length > 0 &&
    "room" in value && typeof value.room === "string";
}

function isCourse(value: unknown): value is TimetableCourse {
  return typeof value === "object" && value !== null &&
    "courseNo" in value && typeof value.courseNo === "string" && courseNumberPattern.test(value.courseNo) &&
    "schoolName" in value && typeof value.schoolName === "string" && Boolean(value.schoolName.trim()) &&
    "meetings" in value && Array.isArray(value.meetings) && value.meetings.every(isMeeting);
}

function isTimetable(value: unknown): value is Timetable {
  return typeof value === "object" && value !== null &&
    "semester" in value && isSemester(value.semester) &&
    "courses" in value && Array.isArray(value.courses) && value.courses.every(isCourse);
}

export class TimetableCache {
  private readonly caches = new Map<string, LocalCache<Timetable>>();

  constructor(private readonly directory: string) {}

  forStudent(studentId: string) {
    let cache = this.caches.get(studentId);
    if (!cache) {
      const key = createHash("sha256").update(studentId).digest("hex");
      cache = new LocalCache(join(this.directory, "accounts", key, "timetable.json"), isTimetable);
      this.caches.set(studentId, cache);
    }
    return cache;
  }
}
