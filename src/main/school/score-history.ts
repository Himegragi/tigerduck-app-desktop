import { net } from "electron";
import type { ScoreCourse, ScoreHistoryData, ScoreHistoryResult, ScoreHistorySnapshot, ScoreSemester } from "../../shared/score-history";
import { accountCacheKey } from "../account-cache-key";
import type { LocalCache } from "../local-cache";
import type { SyncStatusSource } from "../sync-status";
import { isRecord } from "../timetable/course-selection";
import { schoolCacheFreshnessMs } from "./school-cache-freshness";
import { SchoolRequestError, SchoolSessionExpired } from "./school-http";
import type { SchoolLogin, SchoolSession } from "./school-login";

// Preserve the transcript parser's overflow credit value through JSON round trips.
type SavedCourse = Omit<ScoreCourse, "credits"> & { credits: number | "Infinity" | null };
type SavedSemester = Omit<ScoreSemester, "courses"> & { courses: SavedCourse[] };
interface SavedScoreHistory extends Omit<ScoreHistoryData, "semesters"> {
  owner: string;
  semesters: SavedSemester[];
}

function isSavedCourse(value: unknown): value is SavedCourse {
  return isRecord(value) && typeof value.code === "string" && typeof value.name === "string" &&
    typeof value.grade === "string" && typeof value.passed === "boolean" && typeof value.remark === "string" &&
    (value.credits === null || value.credits === "Infinity" || Number.isFinite(value.credits));
}

function isSavedRankingStats(value: unknown) {
  return isRecord(value) && (value.gpa === null || Number.isFinite(value.gpa)) &&
    (value.classRank === null || Number.isSafeInteger(value.classRank)) &&
    (value.deptRank == null || Number.isSafeInteger(value.deptRank));
}

function isSavedRanking(value: unknown): boolean {
  return isRecord(value) && typeof value.term === "string" &&
    (value.headingParts === undefined || (isRecord(value.headingParts) &&
      typeof value.headingParts.year === "string" && typeof value.headingParts.season === "string")) &&
    isSavedRankingStats(value) &&
    (value.cumulative === undefined || isSavedRankingStats(value.cumulative));
}

function isSavedSemester(value: unknown): value is SavedSemester {
  return isRecord(value) && isSavedRanking(value) && Array.isArray(value.courses) && value.courses.every(isSavedCourse);
}

export function isSavedScoreHistory(value: unknown): value is SavedScoreHistory {
  return isRecord(value) && typeof value.owner === "string" && /^[a-f\d]{64}$/.test(value.owner) &&
    Array.isArray(value.semesters) && value.semesters.every(isSavedSemester) &&
    (value.rankings === undefined || (Array.isArray(value.rankings) && value.rankings.every(isSavedRanking)));
}

export class SchoolScoreHistory {
  private expiredSession?: SchoolSession;
  private pending?: { session: SchoolSession; result: Promise<ScoreHistoryResult> };

  constructor(
    private readonly school: SchoolLogin,
    private readonly cache: LocalCache<SavedScoreHistory>,
    private readonly status: SyncStatusSource,
  ) {}

  private isCurrentSession(session: SchoolSession) {
    return session === this.school.getSession();
  }

  async readCached(): Promise<ScoreHistorySnapshot | undefined> {
    const session = this.school.getSession();
    if (!session) return;
    const snapshot = await this.cache.read().catch(() => undefined);
    if (!this.isCurrentSession(session) || snapshot?.data.owner !== accountCacheKey(session.studentId)) return;
    const semesters = snapshot.data.semesters.map(semester => ({
      ...semester,
      courses: semester.courses.map(course => ({ ...course, credits: course.credits === "Infinity" ? Infinity : course.credits })),
    }));
    return { semesters, rankings: snapshot.data.rankings, lastUpdatedAt: snapshot.lastUpdatedAt };
  }

  clear() {
    this.expiredSession = undefined;
  }

  async read(): Promise<ScoreHistoryResult> {
    const session = this.school.getSession();
    if (!session) return { error: "session-expired" };
    if (!net.isOnline()) return this.refresh();
    const cached = await this.readCached();
    if (!this.isCurrentSession(session)) return { error: "session-expired" };
    if (cached && Date.now() - Date.parse(cached.lastUpdatedAt) < schoolCacheFreshnessMs) {
      if (this.expiredSession === session) return { error: "session-expired" };
      // A new sign-in after a score session expired must recover even with a fresh snapshot.
      if (!this.expiredSession) return cached;
    }
    return this.refresh();
  }

  async refresh(): Promise<ScoreHistoryResult> {
    const session = this.school.getSession();
    if (!session) return { error: "session-expired" };
    if (this.pending?.session === session) return this.pending.result;
    const result = this.status.track("scoreSystem", () => this.fetchAndSave(session), (outcome) => {
      if (!this.isCurrentSession(session)) return null;
      const lastAttemptAt = new Date(Date.now()).toISOString();
      return "error" in outcome
        ? { error: outcome.error, lastAttemptAt }
        : { ok: true, lastAttemptAt, lastSyncedAt: outcome.lastUpdatedAt };
    });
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
      if (!this.isCurrentSession(session)) return { error: "session-expired" };
      if (data === null) return { error: "parse-failed" };
      const lastUpdatedAt = new Date().toISOString();
      const saved: SavedScoreHistory = {
        owner: accountCacheKey(session.studentId),
        rankings: data.rankings,
        semesters: data.semesters.map(semester => ({
          ...semester,
          courses: semester.courses.map(course => ({ ...course, credits: course.credits === Infinity ? "Infinity" : course.credits })),
        })),
      };
      await this.cache.update(() => this.isCurrentSession(session) ? saved : undefined, lastUpdatedAt).catch(() => {
        // A failed disk write leaves the previous snapshot and the live scores usable.
      });
      if (!this.isCurrentSession(session)) return { error: "session-expired" };
      this.expiredSession = undefined;
      return { ...data, lastUpdatedAt };
    } catch (error) {
      if (!this.isCurrentSession(session)) return { error: "session-expired" };
      if (error instanceof SchoolSessionExpired) {
        this.expiredSession = session;
        return { error: "session-expired" };
      }
      if (error instanceof SchoolRequestError && error.kind === "unreachable") return { error: "offline" };
      return { error: "failed" };
    }
  }
}
