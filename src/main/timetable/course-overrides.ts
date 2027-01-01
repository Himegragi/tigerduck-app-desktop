import { accountCacheKey } from "../account-cache-key";
import {
  courseDisplayNameLimit, courseNameLocale, courseOverrideKey,
  type CourseLanguage, type CourseOverride, type CourseOverrideEdit, type CourseOverrideField, type CourseOverrides,
} from "../../shared/course-overrides";
import type { LocalCache } from "../local-cache";
import type { SchoolLogin } from "../school/school-login";
import { courseNumberPattern, isRecord, isSemester } from "./course-selection";
import type { SchoolTimetable } from "./timetable";

interface OwnedCourseOverrides {
  owner: string;
  courses: CourseOverrides;
}

type SchoolSession = NonNullable<ReturnType<SchoolLogin["getSession"]>>;

export function isCourseDisplayName(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && value.length <= courseDisplayNameLimit &&
    value.length > 0 && value === value.trim() && !/[\r\n]/.test(value));
}

export function isCourseColor(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && value.length === 7 && /^#[0-9a-f]{6}$/i.test(value));
}

export function isCourseOverrideEdit(value: unknown): value is CourseOverrideEdit {
  return isRecord(value) && (value.name !== undefined || value.color !== undefined || value.ignoreAssignments !== undefined) &&
    Object.keys(value).every((key) => key === "name" || key === "color" || key === "ignoreAssignments") &&
    (value.ignoreAssignments === undefined || typeof value.ignoreAssignments === "boolean") &&
    (value.name === undefined || isCourseDisplayName(value.name)) &&
    (value.color === undefined || isCourseColor(value.color));
}

function isField(
  value: unknown, isValue: (value: unknown) => value is string | null,
): value is CourseOverrideField {
  return isRecord(value) && isValue(value.value) &&
    typeof value.editedAt === "string" && Number.isFinite(Date.parse(value.editedAt));
}

export function isOwnedCourseOverrides(value: unknown): value is OwnedCourseOverrides {
  if (!isRecord(value) || typeof value.owner !== "string" || !/^[a-f\d]{64}$/.test(value.owner) ||
      !isRecord(value.courses)) return false;
  return Object.entries(value.courses).every(([key, course]) => {
    const [namespace, semester, courseNo] = key.split(":");
    return namespace === "client" && isSemester(semester) && courseNumberPattern.test(courseNo ?? "") &&
      key === courseOverrideKey(semester, courseNo) && isRecord(course) && isRecord(course.names) &&
      (course.reassignedColor === undefined || (typeof course.reassignedColor === "string" && isCourseColor(course.reassignedColor))) &&
      (course.nameLocale === undefined || course.nameLocale === "en" || course.nameLocale === "zh") &&
      (course.color === undefined || isField(course.color, isCourseColor)) &&
      (course.ignoreAssignments === undefined || typeof course.ignoreAssignments === "boolean") &&
      (course.ignoreAssignmentsPendingAt === undefined || (typeof course.ignoreAssignments === "boolean" &&
        typeof course.ignoreAssignmentsPendingAt === "string" && Number.isFinite(Date.parse(course.ignoreAssignmentsPendingAt)))) &&
      Object.entries(course.names).every(([locale, field]) =>
        (locale === "en" || locale === "zh") && isField(field, isCourseDisplayName));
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
    return current?.data.owner === accountCacheKey(session.studentId) ? current.data.courses : {};
  }

  update(session: SchoolSession, isCurrent: () => boolean, apply: (courses: CourseOverrides) => void) {
    const owner = accountCacheKey(session.studentId);
    return this.cache.update((current) => {
      if (session !== this.school.getSession() || !isCurrent()) return undefined;
      const courses = current?.owner === owner ? current.courses : {};
      apply(courses);
      return { owner, courses };
    });
  }

  async save(
    semester: string, courseNo: string, locale: CourseLanguage, edit: CourseOverrideEdit,
    readTimetable = () => this.timetable.readCached(),
  ): Promise<CourseOverride> {
    const session = this.school.getSession();
    if (!session) throw new Error("No school session");
    const snapshot = await readTimetable();
    if (session !== this.school.getSession() || snapshot?.data.semester !== semester ||
        !snapshot.data.courses.some((course) => course.courseNo === courseNo)) {
      throw new Error("Course is no longer in the timetable");
    }

    const owner = accountCacheKey(session.studentId);
    const key = courseOverrideKey(semester, courseNo);
    let saved: CourseOverride | undefined;
    await this.cache.update((current) => {
      if (session !== this.school.getSession()) return undefined;
      const courses = current?.owner === owner ? current.courses : {};
      const previous = courses[key];
      const editedAt = new Date().toISOString();
      saved = { ...previous, names: { ...previous?.names } };
      if (edit.ignoreAssignments !== undefined) {
        saved.ignoreAssignments = edit.ignoreAssignments;
        saved.ignoreAssignmentsPendingAt = editedAt;
      }
      if (edit.name !== undefined) {
        saved.nameLocale = courseNameLocale(saved, locale);
        if (edit.name === null) {
          const other = saved.nameLocale === "en" ? "zh" : "en";
          if (saved.names[other]?.value) saved.names[other] = { value: null, editedAt };
        }
        saved.names[saved.nameLocale] = { value: edit.name, editedAt };
      }
      if (edit.color !== undefined) saved.color = { value: edit.color?.toLowerCase() ?? null, editedAt };
      return { owner, courses: { ...courses, [key]: saved } };
    });
    if (!saved || session !== this.school.getSession()) throw new Error("School session changed");
    return saved;
  }
}
