import {
  courseDisplayNameLimit, courseOverrideKey,
  type CourseLanguage, type CourseOverride, type CourseOverrideField, type CourseOverrides,
} from "../../shared/course-overrides";
import type { LocalCache } from "../local-cache";
import type { SchoolLogin } from "../school/school-login";
import { courseNumberPattern, isRecord, isSemester } from "./course-selection";
import type { SchoolTimetable } from "./timetable";
import { timetableOwner } from "./timetable-cache";

interface OwnedCourseOverrides {
  owner: string;
  courses: CourseOverrides;
}

export function isCourseDisplayName(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && value.length <= courseDisplayNameLimit &&
    value.length > 0 && value === value.trim() && !/[\r\n]/.test(value));
}

function isNameField(value: unknown): value is CourseOverrideField {
  return isRecord(value) && isCourseDisplayName(value.value) &&
    typeof value.editedAt === "string" && Number.isFinite(Date.parse(value.editedAt));
}

export function isOwnedCourseOverrides(value: unknown): value is OwnedCourseOverrides {
  if (!isRecord(value) || typeof value.owner !== "string" || !/^[a-f\d]{64}$/.test(value.owner) ||
      !isRecord(value.courses)) return false;
  return Object.entries(value.courses).every(([key, course]) => {
    const [namespace, semester, courseNo] = key.split(":");
    return namespace === "client" && isSemester(semester) && courseNumberPattern.test(courseNo ?? "") &&
      key === courseOverrideKey(semester, courseNo) && isRecord(course) && isRecord(course.names) &&
      Object.entries(course.names).every(([locale, field]) =>
        (locale === "en" || locale === "zh") && isNameField(field));
  });
}

export class LocalCourseOverrides {
  constructor(
    private readonly school: SchoolLogin,
    private readonly timetable: SchoolTimetable,
    private readonly cache: LocalCache<OwnedCourseOverrides>,
  ) {}

  async read(): Promise<CourseOverrides> {
    const session = this.school.getSession();
    if (!session) throw new Error("No school session");
    const current = await this.cache.read();
    if (session !== this.school.getSession()) throw new Error("School session changed");
    return current?.data.owner === timetableOwner(session.studentId) ? current.data.courses : {};
  }

  async save(semester: string, courseNo: string, locale: CourseLanguage, name: string | null): Promise<CourseOverride> {
    const session = this.school.getSession();
    if (!session) throw new Error("No school session");
    const snapshot = await this.timetable.readCached();
    if (session !== this.school.getSession() || snapshot?.data.semester !== semester ||
        !snapshot.data.courses.some((course) => course.courseNo === courseNo)) {
      throw new Error("Course is no longer in the timetable");
    }

    const owner = timetableOwner(session.studentId);
    const key = courseOverrideKey(semester, courseNo);
    const editedAt = new Date().toISOString();
    let saved: CourseOverride | undefined;
    await this.cache.update((current) => {
      if (session !== this.school.getSession()) return undefined;
      const courses = current?.owner === owner ? current.courses : {};
      saved = { names: { ...courses[key]?.names, [locale]: { value: name, editedAt } } };
      return { owner, courses: { ...courses, [key]: saved } };
    });
    if (!saved || session !== this.school.getSession()) throw new Error("School session changed");
    return saved;
  }
}
