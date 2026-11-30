import type { CatalogConflict, CatalogCourse, CachedTimetable, TimetableCourse } from "../../shared/timetable";
import { accountCacheKey } from "../account-cache-key";
import type { LocalCache } from "../local-cache";
import type { SchoolSession } from "../school/school-login";
import type { TigerSyncClient } from "../tigersync/client";
import { courseFromRows, courseNumberPattern, isRecord, isSemester } from "./course-selection";
import { isCourse } from "./timetable-cache";

interface ManualCourse extends TimetableCourse {
  // null for a settled or local-only edit. Older caches use the snapshot timestamp.
  addedAt?: string | null;
  acknowledged?: boolean;
}

interface CourseDeletion {
  legacyEditedAt?: string;
  kind?: "hide" | "remove";
  pendingAt?: string;
  acknowledged?: boolean;
}

interface SavedCourses {
  owner: string;
  terms: Record<string, ManualCourse[]>;
  hidden?: Record<string, Record<string, CourseDeletion>>;
}

export function isSavedCourses(value: unknown): value is SavedCourses {
  return isRecord(value) && typeof value.owner === "string" && isRecord(value.terms) &&
    (value.hidden === undefined || (isRecord(value.hidden) &&
      Object.entries(value.hidden).every(([term, rows]) => isSemester(term) && isRecord(rows) &&
        Object.entries(rows).every(([number, edit]) => courseNumberPattern.test(number) && isRecord(edit) &&
          (edit.acknowledged === undefined || typeof edit.acknowledged === "boolean") &&
          (edit.legacyEditedAt === undefined || (typeof edit.legacyEditedAt === "string" && Number.isFinite(Date.parse(edit.legacyEditedAt)))) &&
          (edit.kind === undefined || edit.kind === "hide" || edit.kind === "remove") &&
          (edit.pendingAt === undefined || (typeof edit.pendingAt === "string" && Number.isFinite(Date.parse(edit.pendingAt)))))))) &&
    Object.entries(value.terms).every(([term, rows]) => isSemester(term) && Array.isArray(rows) && rows.every(row =>
      isCourse(row) && (!("acknowledged" in row) || typeof row.acknowledged === "boolean") && (!("addedAt" in row) || row.addedAt === null ||
        (typeof row.addedAt === "string" && Number.isFinite(Date.parse(row.addedAt))))));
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
  private readonly catalogs = new WeakMap<SchoolSession, Map<string, Map<string, CatalogCourse>>>();

  constructor(private readonly cache: LocalCache<SavedCourses>, private readonly client: TigerSyncClient,
    private readonly session: () => SchoolSession | undefined) {}

  private update(edit: (saved: SavedCourses | undefined) => SavedCourses | undefined) {
    return this.cache.update((saved, previousUpdatedAt) => {
      // Any write replaces the snapshot clock, including edits in another semester.
      if (saved) for (const courses of Object.values(saved.terms)) {
        for (const course of courses) {
          if (course.addedAt === undefined) course.addedAt = previousUpdatedAt;
        }
      }
      for (const rows of Object.values(saved?.hidden ?? {})) {
        for (const deletion of Object.values(rows)) {
          if (deletion.kind === "hide" && deletion.acknowledged === undefined && !deletion.pendingAt) {
            deletion.legacyEditedAt ??= previousUpdatedAt;
          }
        }
      }
      return edit(saved);
    });
  }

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
    const semesters = this.catalogs.get(session) ?? new Map<string, Map<string, CatalogCourse>>();
    semesters.set(semester, courses);
    this.catalogs.set(session, semesters);
    return [...courses.values()];
  }

  async setAdded(session: SchoolSession, semester: string, number: string, added: boolean, sync: boolean, base: TimetableCourse[]) {
    const course = this.catalogs.get(session)?.get(semester)?.get(number);
    if (!course) throw new Error("Unknown catalog course");
    const owner = accountCacheKey(session.studentId);
    let conflict: CatalogConflict | undefined;
    await this.update(previous => {
      if (session !== this.session()) throw new Error("School session changed");
      const saved: SavedCourses = previous?.owner === owner ? previous : { owner, terms: {} };
      const courses = saved.terms[semester] ??= [];
      if (!added) {
        const removed = courses.find(row => row.courseNo === number);
        if (!removed) return;
        // A pending upload may already have reached the server.
        if (removed.acknowledged !== false || removed.addedAt !== null) {
          const hidden = (saved.hidden ??= {})[semester] ??= {};
          hidden[number] = { kind: "remove", acknowledged: false, pendingAt: sync ? new Date().toISOString() : undefined };
        }
        saved.terms[semester] = courses.filter(row => row.courseNo !== number);
        return saved;
      }
      const occupied = new Map([...courses, ...base].map(row => [row.courseNo, row]));
      const effectiveCourse = occupied.get(number) ?? course;
      for (const hidden of Object.keys(saved.hidden?.[semester] ?? {})) occupied.delete(hidden);
      if (!occupied.has(number)) {
        for (const { weekday, period } of effectiveCourse.meetings) {
          const existing = [...occupied.values()].filter(row =>
            row.meetings.some(meeting => meeting.weekday === weekday && meeting.period === period));
          if (existing.length >= 2) {
            conflict = { weekday, period, existing: existing.map(row => row.schoolName) };
            return;
          }
        }
      }
      if (saved.hidden?.[semester]) delete saved.hidden[semester][number];
      if (courses.some(row => row.courseNo === number)) return;
      const { courseNo, schoolName, meetings, enrollment } = course;
      courses.push({ courseNo, schoolName, meetings, enrollment, instructor: course.instructor,
        acknowledged: false, addedAt: sync ? new Date().toISOString() : null });
      return saved;
    });
    return conflict;
  }

  async hide(session: SchoolSession, semester: string, number: string, listedBySchool: boolean, sync: boolean) {
    const owner = accountCacheKey(session.studentId);
    await this.update(previous => {
      if (session !== this.session()) throw new Error("School session changed");
      const saved: SavedCourses = previous?.owner === owner ? previous : { owner, terms: {} };
      const hidden = (saved.hidden ??= {})[semester] ??= {};
      if (Object.hasOwn(hidden, number)) return;
      const manuallyAdded = saved.terms[semester]?.some(row => row.courseNo === number);
      const kind = listedBySchool ? "hide" : manuallyAdded ? "remove" : undefined;
      hidden[number] = { kind, acknowledged: false, pendingAt: sync ? new Date().toISOString() : undefined };
      if (saved.terms[semester]) saved.terms[semester] = saved.terms[semester].filter(row => row.courseNo !== number);
      return saved;
    });
  }

  async pendingDeletes(session: SchoolSession) {
    const saved = (await this.cache.read())?.data;
    if (saved?.owner !== accountCacheKey(session.studentId) || session !== this.session()) return [];
    return Object.entries(saved.hidden ?? {}).flatMap(([semester, rows]) =>
      Object.entries(rows).flatMap(([number, { kind, pendingAt }]) => pendingAt ? [{ semester, number, kind, at: pendingAt }] : []));
  }

  async finishDelete(session: SchoolSession, semester: string, number: string, at: string) {
    await this.update(saved => {
      if (session !== this.session() || saved?.owner !== accountCacheKey(session.studentId)) return;
      const hidden = saved.hidden?.[semester];
      if (hidden?.[number]?.pendingAt !== at) return;
      delete hidden[number].pendingAt;
      hidden[number].acknowledged = true;
      return saved;
    });
  }

  async pending(session: SchoolSession) {
    const saved = await this.cache.read();
    if (saved?.data.owner !== accountCacheKey(session.studentId) || session !== this.session()) return [];
    return Object.entries(saved.data.terms).flatMap(([semester, courses]) => courses.flatMap(course =>
      course.addedAt === null ? [] : [{ semester, course, addedAt: course.addedAt ?? saved.lastUpdatedAt }]));
  }

  async finishAdd(session: SchoolSession, semester: string, number: string, addedAt: string,
    isCurrent: () => boolean, applied: boolean) {
    await this.update(saved => {
      if (!isCurrent() || saved?.owner !== accountCacheKey(session.studentId)) return;
      const course = saved.terms[semester]?.find(row => row.courseNo === number);
      if (!course || course.addedAt !== addedAt) return;
      if (applied) {
        course.addedAt = null;
        course.acknowledged = true;
      } else saved.terms[semester] = saved.terms[semester].filter(row => row !== course);
      return saved;
    });
  }

  async signOutState(session: SchoolSession) {
    const saved = (await this.cache.read())?.data;
    if (saved?.owner !== accountCacheKey(session.studentId) || session !== this.session()) {
      return { held: false, unsent: false };
    }
    const additions = Object.values(saved.terms).flat();
    const deletions = Object.values(saved.hidden ?? {}).flatMap(rows => Object.values(rows));
    return {
      held: additions.length > 0 || deletions.length > 0,
      unsent: additions.some(row => !row.acknowledged) || deletions.some(row => !row.acknowledged),
    };
  }

  async reconcileRoster(session: SchoolSession, isCurrent: () => boolean,
    contains: (semester: string, number: string) => boolean,
    previouslyKnown: (semester: string, number: string) => boolean,
    tombstone: (semester: string, number: string) => unknown,
    previouslyHiddenAt: (semester: string, number: string) => string | undefined) {
    await this.update(saved => {
      if (!isCurrent() || saved?.owner !== accountCacheKey(session.studentId)) return;
      for (const [semester, courses] of Object.entries(saved.terms)) {
        saved.terms[semester] = courses.filter(course => {
          if (course.addedAt !== null || course.acknowledged === false) return true;
          if (contains(semester, course.courseNo)) {
            course.acknowledged = true;
            return true;
          }
          // Old caches used null for both local-only and uploaded additions.
          return !course.acknowledged && !previouslyKnown(semester, course.courseNo);
        });
      }
      for (const [semester, rows] of Object.entries(saved.hidden ?? {})) {
        for (const [number, deletion] of Object.entries(rows)) {
          if (deletion.pendingAt || deletion.acknowledged === false) continue;
          const kind = tombstone(semester, number);
          if (deletion.acknowledged === undefined) {
            const hiddenAt = previouslyHiddenAt(semester, number);
            // Older profiles only recorded the manual cache write time. An earlier
            // roster cannot confirm a hide that may have been made afterwards.
            const observedHide = deletion.kind === "hide" && hiddenAt && deletion.legacyEditedAt &&
              Date.parse(hiddenAt) >= Date.parse(deletion.legacyEditedAt);
            if (observedHide || ((kind === "hide" || kind === "remove") && (!deletion.kind || deletion.kind === kind))) {
              deletion.acknowledged = true;
            }
          }
          if (deletion.acknowledged && contains(semester, number) && kind !== "hide" && kind !== "reset") {
            delete rows[number];
          }
        }
      }
      return saved;
    });
  }

  async shareTerms(session: SchoolSession, terms: Map<string, Set<string>>) {
    const saved = (await this.cache.read())?.data;
    if (session !== this.session()) return [];
    if (saved?.owner === accountCacheKey(session.studentId)) {
      for (const [semester, courses] of Object.entries(saved.terms)) {
        const numbers = terms.get(semester) ?? new Set<string>();
        for (const course of courses) numbers.add(course.courseNo);
        terms.set(semester, numbers);
      }
      for (const [semester, hidden] of Object.entries(saved.hidden ?? {})) {
        for (const number of Object.keys(hidden)) terms.get(semester)?.delete(number);
      }
    }
    return [...terms].filter(([, numbers]) => numbers.size)
      .map(([semester, numbers]) => ({ semester, courseNos: [...numbers] }));
  }

  async include(session: SchoolSession, snapshot?: CachedTimetable) {
    if (!snapshot) return;
    const saved = (await this.cache.read())?.data;
    if (session !== this.session()) return;
    if (saved?.owner !== accountCacheKey(session.studentId)) return snapshot;
    const additions = saved.terms[snapshot.data.semester] ?? [];
    const hidden = saved.hidden?.[snapshot.data.semester];
    const courses = new Map(snapshot.data.courses.map(course => [course.courseNo, course]));
    for (const addition of additions) {
      const existing = courses.get(addition.courseNo);
      if (!existing) courses.set(addition.courseNo, addition);
      else if (existing.enrollment?.enrolledCount === undefined && addition.enrollment) {
        courses.set(addition.courseNo, { ...existing, enrollment: { ...addition.enrollment,
          credits: existing.enrollment?.credits ?? addition.enrollment.credits } });
      }
    }
    for (const number of Object.keys(hidden ?? {})) courses.delete(number);
    return { ...snapshot, data: { ...snapshot.data, courses: [...courses.values()] } };
  }
}
