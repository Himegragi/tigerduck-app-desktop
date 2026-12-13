import { accountCacheKey } from "../account-cache-key";
import type { CachedTimetable, TimetableRefresh } from "../../shared/timetable";
import type { TeachingTerms } from "../calendar/teaching-terms";
import type { LocalCache } from "../local-cache";
import { isRefusedSignIn, schoolRequestFailure, SchoolRequestError, SchoolSessionExpired } from "../school/school-http";
import type { SchoolLogin } from "../school/school-login";
import { transcriptCourseRows } from "../school/transcript";
import type { SyncStatusSource } from "../sync-status";
import { CourseQuery, readEnrollment } from "./course-selection";
import { transcriptRoster } from "./transcript-roster";
import { SelectionTerm } from "./selection-term";
import type { HistoricalRosters, OwnedTimetable } from "./timetable-cache";

type SchoolSession = NonNullable<ReturnType<SchoolLogin["getSession"]>>;

export class SchoolTimetable {
  private readonly historicalTables = new WeakMap<SchoolSession, Map<string, CachedTimetable>>();
  private readonly pendingTranscripts = new WeakMap<SchoolSession, Promise<string[][] | undefined>>();

  async historicalRosters(session: SchoolSession) {
    const saved = (await this.history.read())?.data;
    return session === this.school.getSession() && saved?.owner === accountCacheKey(session.studentId) ? saved.terms : {};
  }

  historicalSnapshot(session: SchoolSession, semester: string) {
    if (session !== this.school.getSession()) return undefined;
    return this.historicalTables.get(session)?.get(semester);
  }

  private readonly query: CourseQuery;
  private readonly selectionTerm: SelectionTerm;
  private pending?: { session: SchoolSession; result: Promise<TimetableRefresh> };

  constructor(
    private readonly school: SchoolLogin,
    private readonly cache: LocalCache<OwnedTimetable>,
    private readonly history: LocalCache<HistoricalRosters>,
    cacheDirectory: string,
    schoolOrigin: string | undefined,
    teachingTerms: TeachingTerms,
    private readonly status: SyncStatusSource,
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

  async semesters() {
    const session = this.school.getSession();
    if (!session) return [];
    const catalog = [...new Set((await this.query.semesters()).map((entry) => entry.semester))];
    if (session !== this.school.getSession()) return [];
    const admission = /^.([0-9]{3})/.exec(session.studentId);
    return admission ? catalog.filter((term) => Number(term.slice(0, -1).trim()) >= Number(admission[1]))
      : catalog.slice(0, 6);
  }

  async historical(semester: string, language: "zh" | "en"): Promise<TimetableRefresh> {
    const session = this.school.getSession();
    if (!session) return { status: "unavailable" };
    try {
      const codes = await this.readHistoricalRoster(session, semester);
      if (session !== this.school.getSession() || !codes) return { status: "unavailable" };
      const courses = await Promise.all(codes.map((code) => this.query.lookup(semester, code, language)));
      if (session !== this.school.getSession()) return { status: "unavailable" };
      const snapshot = { lastUpdatedAt: new Date().toISOString(),
        data: { semester, courses: courses.filter((course) => course.meetings.length > 0) } };
      const owner = accountCacheKey(session.studentId);
      await this.history.update(previous => {
        const saved = previous?.owner === owner ? previous : { owner, terms: {} };
        saved.terms[semester] = snapshot.data.courses.map(course => course.courseNo);
        return saved;
      }, undefined, () => session === this.school.getSession()).catch(() => {
        // The live timetable is still usable when the offline roster cannot be saved.
      });
      if (session !== this.school.getSession()) return { status: "unavailable" };
      const tables = this.historicalTables.get(session) ?? new Map<string, CachedTimetable>();
      tables.set(semester, snapshot);
      this.historicalTables.set(session, tables);
      return { status: "updated", snapshot };
    } catch (error) {
      const current = this.school.getSession();
      if (current !== session) {
        return { status: !current && error instanceof SchoolSessionExpired ? "session-expired" : "unavailable" };
      }
      if (isRefusedSignIn(error)) return { status: "sign-in-failed" };
      return { status: error instanceof SchoolSessionExpired ? "session-expired" : "unavailable" };
    }
  }

  private async readHistoricalRoster(session: SchoolSession, semester: string) {
    let pending = this.pendingTranscripts.get(session);
    if (!pending) {
      pending = this.readHistoricalTranscript(session);
      this.pendingTranscripts.set(session, pending);
    }
    try {
      const rows = await pending;
      if (session !== this.school.getSession() || !rows) return undefined;
      return transcriptRoster(rows, semester);
    } finally {
      if (this.pendingTranscripts.get(session) === pending) this.pendingTranscripts.delete(session);
    }
  }

  private async readHistoricalTranscript(session: SchoolSession) {
    const result = await this.status.track("scoreSystem", async () => {
      try {
        const html = await this.school.readWithRetry(session, () => this.school.transcript(session));
        if (session !== this.school.getSession()) return { error: new SchoolSessionExpired() };
        return { rows: transcriptCourseRows(html) };
      } catch (error) {
        return { error };
      }
    }, (outcome) => {
      if (session !== this.school.getSession()) return null;
      if (!("error" in outcome)) return { ok: true };
      if (isRefusedSignIn(outcome.error)) return null;
      return { error: schoolRequestFailure(outcome.error) };
    });
    if (session !== this.school.getSession() && !(result.error instanceof SchoolSessionExpired)) return undefined;
    if ("error" in result) throw result.error;
    return result.rows;
  }

  async refresh(language: "zh" | "en"): Promise<TimetableRefresh> {
    const session = this.school.getSession();
    if (!session) return { status: "unavailable" };
    if (this.pending?.session !== session) {
      this.pending = { session, result: this.fetchAndSave(session, language) };
    }
    const pending = this.pending;
    try {
      const result = await pending.result;
      return session === this.school.getSession() ? result : { status: "unavailable" };
    } catch (error) {
      if (session !== this.school.getSession()) return { status: "unavailable" };
      if (error instanceof SchoolSessionExpired) return { status: "session-expired" };
      if (isRefusedSignIn(error)) return { status: "sign-in-failed" };
      return { status: error instanceof SchoolRequestError && error.kind === "unreachable" ? "offline" : "unavailable" };
    } finally {
      if (this.pending === pending) this.pending = undefined;
    }
  }

  private async readCurrentRoster(session: SchoolSession) {
    const connection = session.connection ?? await this.school.renewSession(session);
    const checkSession = () => {
      if (session !== this.school.getSession()) throw new SchoolSessionExpired();
    };
    checkSession();
    if (!connection) throw new SchoolSessionExpired();
    return readEnrollment(connection.courseSelection, checkSession).catch(async (error: unknown) => {
      checkSession();
      if (!(error instanceof SchoolSessionExpired)) throw error;
      const renewed = await this.school.renewSession(session, connection);
      checkSession();
      if (!renewed) throw error;
      return readEnrollment(renewed.courseSelection, checkSession);
    });
  }

  private async fetchAndSave(session: SchoolSession, language: "zh" | "en"): Promise<TimetableRefresh> {
    const courseNumbers = await this.school.readWithRetry(session, () => this.readCurrentRoster(session));
    if (session !== this.school.getSession()) return { status: "unavailable" };
    const semester = await this.selectionTerm.resolve();
    if (session !== this.school.getSession()) return { status: "unavailable" };
    const courses = await Promise.all(courseNumbers.map((courseNo) =>
      this.query.lookup(semester, courseNo, language)));
    if (session !== this.school.getSession()) return { status: "unavailable" };
    await this.cache.write({ owner: accountCacheKey(session.studentId), timetable: { semester, courses } },
      () => session === this.school.getSession());
    if (session !== this.school.getSession()) return { status: "unavailable" };
    const snapshot = await this.readCached();
    return snapshot && session === this.school.getSession()
      ? { status: "updated", snapshot }
      : { status: "unavailable" };
  }
}
