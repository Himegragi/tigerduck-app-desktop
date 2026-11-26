import type { TimetableRefresh } from "../../shared/timetable";
import { SchoolRequestError } from "../school/school-http";
import type { SchoolLogin } from "../school/school-login";
import { CourseQuery, readEnrollment } from "./course-selection";
import { SelectionTerm } from "./selection-term";
import { TimetableCache } from "./timetable-cache";

type SchoolSession = NonNullable<ReturnType<SchoolLogin["getSession"]>>;

export class SchoolTimetable {
  private readonly query: CourseQuery;
  private readonly selectionTerm: SelectionTerm;
  private readonly cache: TimetableCache;
  private pending?: { session: SchoolSession; result: Promise<TimetableRefresh> };

  constructor(
    private readonly school: SchoolLogin,
    cacheDirectory: string,
    endpoints: { school?: string; backend?: string },
    private readonly language: "zh" | "en",
  ) {
    this.query = new CourseQuery(endpoints.school);
    this.selectionTerm = new SelectionTerm(cacheDirectory, this.query, endpoints.backend);
    this.cache = new TimetableCache(cacheDirectory);
  }

  async readCached() {
    const session = this.school.getSession();
    if (!session) return undefined;
    const snapshot = await this.cache.forStudent(session.studentId).read();
    return session === this.school.getSession() ? snapshot : undefined;
  }

  async refresh(): Promise<TimetableRefresh> {
    const session = this.school.getSession();
    if (!session) return { status: "unavailable" };
    if (this.pending?.session === session) return this.pending.result;
    const result = this.fetchAndSave(session).catch((error: unknown): TimetableRefresh => ({
      status: error instanceof SchoolRequestError && error.kind === "unreachable" ? "offline" : "unavailable",
    }));
    this.pending = { session, result };
    try {
      return await result;
    } finally {
      if (this.pending?.result === result) this.pending = undefined;
    }
  }

  private async fetchAndSave(session: SchoolSession): Promise<TimetableRefresh> {
    const courseNumbers = await readEnrollment(session.courseSelection);
    const semester = await this.selectionTerm.resolve();
    const courses = await Promise.all(courseNumbers.map((courseNo) =>
      this.query.lookup(semester, courseNo, this.language)));
    if (session !== this.school.getSession()) return { status: "unavailable" };
    const cache = this.cache.forStudent(session.studentId);
    await cache.write({ semester, courses });
    const snapshot = await cache.read();
    return snapshot && session === this.school.getSession()
      ? { status: "updated", snapshot }
      : { status: "unavailable" };
  }
}
