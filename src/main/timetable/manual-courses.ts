import type { CatalogCourse, CachedTimetable, TimetableCourse } from "../../shared/timetable";
import { accountCacheKey } from "../account-cache-key";
import type { LocalCache } from "../local-cache";
import type { SchoolSession } from "../school/school-login";
import type { TigerSyncClient } from "../tigersync/client";
import { courseFromRows, courseNumberPattern, isRecord, isSemester } from "./course-selection";
import { isCourse } from "./timetable-cache";

interface SavedCourses {
  owner: string;
  terms: Record<string, TimetableCourse[]>;
}

export function isSavedCourses(value: unknown): value is SavedCourses {
  return isRecord(value) && typeof value.owner === "string" && isRecord(value.terms) &&
    Object.entries(value.terms).every(([term, rows]) => isSemester(term) && Array.isArray(rows) && rows.every(isCourse));
}

function parseCatalog(document: Record<string, unknown>, semester: string) {
  if (!Array.isArray(document.courses)) throw new Error("Invalid course catalog");
  const groups = new Map<string, Record<string, unknown>[]>();
  for (const row of document.courses) {
    if (!isRecord(row) || row.Semester !== semester || typeof row.CourseNo !== "string" ||
        !courseNumberPattern.test(row.CourseNo)) continue;
    let group = groups.get(row.CourseNo);
    if (!group) groups.set(row.CourseNo, group = []);
    group.push(row);
  }
  const courses = new Map<string, CatalogCourse>();
  const departments = new Map<string, string>();
  if (Array.isArray(document.colleges)) for (const college of document.colleges) {
    if (!isRecord(college) || !Array.isArray(college.departments)) continue;
    for (const dept of college.departments) {
      if (isRecord(dept) && typeof dept.no === "string" && typeof dept.name === "string") {
        departments.set(dept.no, dept.name);
      }
    }
  }
  const dimensions = new Map<string, string>();
  if (Array.isArray(document.dimensions)) for (const entry of document.dimensions) {
    if (isRecord(entry) && typeof entry.no === "string" && typeof entry.name === "string") {
      dimensions.set(entry.no, entry.name);
    }
  }
  for (const [number, rows] of groups) {
    const course = courseFromRows(rows, semester, number);
    const row = rows[0];
    const code = [...departments.keys()].find(code => number.startsWith(code));
    if (course) courses.set(number, { ...course, credits: String(row.CreditPoint ?? 0),
      department: code ? departments.get(code)! : "", dimension: typeof row.Dimension === "string" ? dimensions.get(row.Dimension) ?? row.Dimension : "",
      intensive: row.IsIntensive === true, alliance: row.IsAlliance === true, englishTaught: row.IsEnglishTaught === true,
      instructor: [...new Set(rows.map(row => row.CourseTeacher)
      .filter((teacher): teacher is string => typeof teacher === "string" && !!teacher))].join(", ") });
  }
  return courses;
}

export class ManualCourses {
  private catalogs = new WeakMap<SchoolSession, { semester: string; courses: Map<string, CatalogCourse> }>();

  constructor(private readonly cache: LocalCache<SavedCourses>, private readonly client: TigerSyncClient,
    private readonly session: () => SchoolSession | undefined) {}

  async searchCatalog(session: SchoolSession, semester: string, language: "zh" | "en") {
    const account = { studentId: session.studentId, signal: AbortSignal.timeout(15_000),
      isCurrent: () => session === this.session() };
    const fetch = async (lang: string) => parseCatalog(await this.client.request(account,
      `/course-catalog/${encodeURIComponent(semester)}?language=${lang}`), semester);
    const [primary, alternate] = await Promise.allSettled([fetch(language), fetch(language === "en" ? "zh" : "en")]);
    if (session !== this.session() || (primary.status === "rejected" && alternate.status === "rejected")) {
      throw new Error("Course catalog unavailable");
    }
    const courses = primary.status === "fulfilled" ? primary.value : new Map<string, CatalogCourse>();
    if (alternate.status === "fulfilled") for (const [number, other] of alternate.value) {
      const course = courses.get(number);
      if (course) {
        course.alternateName = other.schoolName;
        course.alternateInstructor = other.instructor;
      } else courses.set(number, other);
    }
    this.catalogs.set(session, { semester, courses });
    return [...courses.values()];
  }

  async setAdded(session: SchoolSession, semester: string, number: string, added: boolean) {
    const catalog = this.catalogs.get(session);
    const course = catalog?.courses.get(number);
    if (!course || catalog?.semester !== semester) throw new Error("Unknown catalog course");
    const owner = accountCacheKey(session.studentId);
    await this.cache.update(previous => {
      if (session !== this.session()) throw new Error("School session changed");
      const saved = previous?.owner === owner ? previous : { owner, terms: {} };
      const courses = saved.terms[semester] ??= [];
      if (!added) {
        saved.terms[semester] = courses.filter(row => row.courseNo !== number);
        return saved;
      }
      if (courses.some(row => row.courseNo === number)) return;
      const { courseNo, schoolName, meetings, enrollment } = course;
      courses.push({ courseNo, schoolName, meetings, enrollment });
      return saved;
    });
  }

  async include(session: SchoolSession, snapshot?: CachedTimetable) {
    if (!snapshot) return;
    const saved = (await this.cache.read())?.data;
    if (session !== this.session()) return;
    const additions = saved?.owner === accountCacheKey(session.studentId) && saved.terms[snapshot.data.semester];
    if (!additions) return snapshot;
    const known = new Set(snapshot.data.courses.map(course => course.courseNo));
    return { ...snapshot, data: { ...snapshot.data, courses: [...snapshot.data.courses,
      ...additions.filter(course => !known.has(course.courseNo))] } };
  }
}
