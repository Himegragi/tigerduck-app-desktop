import { accountCacheKey } from "../account-cache-key";
import type { CachedTimetable, TimetableRefresh } from "../../shared/timetable";
import type { TeachingTerms } from "../calendar/teaching-terms";
import type { LocalCache } from "../local-cache";
import { SchoolRequestError, SchoolSessionExpired } from "../school/school-http";
import type { SchoolLogin } from "../school/school-login";
import { CourseQuery, readEnrollment } from "./course-selection";
import { SelectionTerm } from "./selection-term";
import { type OwnedTimetable } from "./timetable-cache";

type SchoolSession = NonNullable<ReturnType<SchoolLogin["getSession"]>>;

export class SchoolTimetable {
  private readonly query: CourseQuery;
  private readonly selectionTerm: SelectionTerm;
  private pending?: { session: SchoolSession; result: Promise<TimetableRefresh> };

  constructor(
    private readonly school: SchoolLogin,
    private readonly cache: LocalCache<OwnedTimetable>,
    cacheDirectory: string,
    schoolOrigin: string | undefined,
    teachingTerms: TeachingTerms,
  ) {
    this.query = new CourseQuery(schoolOrigin);
    this.selectionTerm = new SelectionTerm(cacheDirectory, this.query, teachingTerms);
  }

  async readCached(): Promise<CachedTimetable | undefined> {
    const session = this.school.getSession();
    if (!session) return undefined;
    const snapshot = await this.cache.read();
    if (session !== this.school.getSession() || snapshot?.data.owner !== accountCacheKey(session.studentId)) {
      return undefined;
    }
    return { data: snapshot.data.timetable, lastUpdatedAt: snapshot.lastUpdatedAt };
  }

  async refresh(language: "zh" | "en"): Promise<TimetableRefresh> {
    const session = this.school.getSession();
    if (!session) return { status: "unavailable" };
    if (this.pending?.session === session) return this.pending.result;
    const result = this.fetchAndSave(session, language).catch((error: unknown): TimetableRefresh => {
      if (error instanceof SchoolSessionExpired && session === this.school.getSession()) {
        return { status: "session-expired" };
      }
      return { status: error instanceof SchoolRequestError && error.kind === "unreachable" ? "offline" : "unavailable" };
    });
    this.pending = { session, result };
    try {
      return await result;
    } finally {
      if (this.pending?.result === result) this.pending = undefined;
    }
  }

  private async fetchAndSave(session: SchoolSession, language: "zh" | "en"): Promise<TimetableRefresh> {
    const connection = session.connection ?? await this.school.renewSession(session);
    if (session !== this.school.getSession()) return { status: "unavailable" };
    if (!connection) return { status: "session-expired" };
    const courseNumbers = await readEnrollment(connection.courseSelection).catch(async (error: unknown) => {
      if (!(error instanceof SchoolSessionExpired)) throw error;
      const renewed = await this.school.renewSession(session, connection);
      if (!renewed || session !== this.school.getSession()) throw error;
      return readEnrollment(renewed.courseSelection);
    });
    if (session !== this.school.getSession()) return { status: "unavailable" };
    const semester = await this.selectionTerm.resolve();
    if (session !== this.school.getSession()) return { status: "unavailable" };
    const courses = await Promise.all(courseNumbers.map((courseNo) =>
      this.query.lookup(semester, courseNo, language)));
    if (session !== this.school.getSession()) return { status: "unavailable" };
    await this.cache.write({ owner: accountCacheKey(session.studentId), timetable: { semester, courses } });
    if (session !== this.school.getSession()) return { status: "unavailable" };
    const snapshot = await this.readCached();
    return snapshot && session === this.school.getSession()
      ? { status: "updated", snapshot }
      : { status: "unavailable" };
  }
}
