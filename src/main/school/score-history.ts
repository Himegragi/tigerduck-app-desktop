import { net } from "electron";
import type { ScoreCourse, ScoreHistoryResult, ScoreHistorySnapshot, ScoreSemester } from "../../shared/score-history";
import { accountCacheKey } from "../account-cache-key";
import type { LocalCache } from "../local-cache";
import { isRecord } from "../timetable/course-selection";
import { SchoolRequestError, SchoolSessionExpired } from "./school-http";
import type { SchoolLogin, SchoolSession } from "./school-login";

// Preserve the transcript parser's overflow credit value through JSON round trips.
type SavedCourse = Omit<ScoreCourse, "credits"> & { credits: number | "Infinity" | null };
type SavedSemester = Omit<ScoreSemester, "courses"> & { courses: SavedCourse[] };
interface SavedScoreHistory {
  owner: string;
  semesters: SavedSemester[];
  hasRankings?: boolean;
}

function isSavedCourse(value: unknown): value is SavedCourse {
  return isRecord(value) && typeof value.code === "string" && typeof value.name === "string" &&
    typeof value.grade === "string" && typeof value.passed === "boolean" && typeof value.remark === "string" &&
    (value.credits === null || value.credits === "Infinity" || Number.isFinite(value.credits));
}

function isSavedSemester(value: unknown): value is SavedSemester {
  return isRecord(value) && typeof value.term === "string" &&
    (value.headingParts === undefined || (isRecord(value.headingParts) &&
      typeof value.headingParts.year === "string" && typeof value.headingParts.season === "string")) &&
    (value.gpa === null || Number.isFinite(value.gpa)) &&
    (value.classRank === null || Number.isSafeInteger(value.classRank)) &&
    Array.isArray(value.courses) && value.courses.every(isSavedCourse);
}

export function isSavedScoreHistory(value: unknown): value is SavedScoreHistory {
  return isRecord(value) && typeof value.owner === "string" && /^[a-f\d]{64}$/.test(value.owner) &&
    (value.hasRankings === undefined || typeof value.hasRankings === "boolean") &&
    Array.isArray(value.semesters) && value.semesters.every(isSavedSemester);
}

export class SchoolScoreHistory {
  private pending?: { session: SchoolSession; result: Promise<ScoreHistoryResult> };

  constructor(private readonly school: SchoolLogin, private readonly cache: LocalCache<SavedScoreHistory>) {}

  async readCached(): Promise<ScoreHistorySnapshot | undefined> {
    const session = this.school.getSession();
    if (!session) return;
    const snapshot = await this.cache.read().catch(() => undefined);
    if (session !== this.school.getSession() || snapshot?.data.owner !== accountCacheKey(session.studentId)) return;
    const semesters = snapshot.data.semesters.map(semester => ({
      ...semester,
      courses: semester.courses.map(course => ({ ...course, credits: course.credits === "Infinity" ? Infinity : course.credits })),
    }));
    return { semesters, hasRankings: snapshot.data.hasRankings, lastUpdatedAt: snapshot.lastUpdatedAt };
  }

  async refresh(): Promise<ScoreHistoryResult> {
    const session = this.school.getSession();
    if (!session) return { error: "session-expired" };
    if (this.pending?.session === session) return this.pending.result;
    const result = this.fetchAndSave(session);
    this.pending = { session, result };
    try {
      return await result;
    } finally {
      if (this.pending?.result === result) this.pending = undefined;
    }
  }

  private async fetchAndSave(session: SchoolSession): Promise<ScoreHistoryResult> {
    if (!net.isOnline()) return { error: "offline" };
    try {
      const data = await this.school.getScoreHistory(session);
      if (session !== this.school.getSession()) return { error: "session-expired" };
      if (data === null) return { error: "parse-failed" };
      const { semesters, hasRankings } = data;
      const lastUpdatedAt = new Date().toISOString();
      const saved: SavedScoreHistory = {
        owner: accountCacheKey(session.studentId),
        hasRankings,
        semesters: semesters.map(semester => ({
          ...semester,
          courses: semester.courses.map(course => ({ ...course, credits: course.credits === Infinity ? "Infinity" : course.credits })),
        })),
      };
      await this.cache.update(() => session === this.school.getSession() ? saved : undefined, lastUpdatedAt).catch(() => {
        // A failed disk write leaves the previous snapshot and the live scores usable.
      });
      if (session !== this.school.getSession()) return { error: "session-expired" };
      return { ...data, lastUpdatedAt };
    } catch (error) {
      if (session !== this.school.getSession() || error instanceof SchoolSessionExpired) return { error: "session-expired" };
      if (error instanceof SchoolRequestError && error.kind === "unreachable") return { error: "offline" };
      return { error: "failed" };
    }
  }
}
