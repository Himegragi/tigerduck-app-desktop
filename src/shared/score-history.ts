export interface ScoreCourse {
  code: string;
  name: string;
  credits: number | null;
  grade: string;
  passed: boolean;
  remark: string;
}

export type ScoreRankingScope = "semester" | "cumulative";

export interface ScoreRankingStats {
  gpa: number | null;
  classRank: number | null;
  deptRank?: number | null;
}

export interface ScoreSemesterRanking extends ScoreRankingStats {
  term: string;
  headingParts?: { year: string; season: string };
  cumulative?: ScoreRankingStats;
}

export interface ScoreSemester extends ScoreSemesterRanking {
  courses: ScoreCourse[];
}

function termOrder(term: string): bigint | undefined {
  const match = /^([+-]?\d+)\s*([12Hh])$/.exec(term);
  return match ? BigInt(match[1]) * 3n + BigInt("12H".indexOf(match[2].toUpperCase())) : undefined;
}

export function compareScoreTerms(a: string, b: string): number {
  const left = termOrder(a);
  const right = termOrder(b);
  if (left === right) return a === b ? 0 : a < b ? -1 : 1;
  if (left === undefined) return -1;
  if (right === undefined) return 1;
  return left < right ? -1 : 1;
}

export function scoreSemesterHeading({ term, headingParts }: Pick<ScoreSemester, "term" | "headingParts">, template: string): string {
  if (!headingParts) return term;
  return template.replace(/%([12])\$s/g, (_, part) => part === "1" ? headingParts.year : headingParts.season);
}

export interface ScoreHistoryData {
  semesters: ScoreSemester[];
  /** Old cached snapshots only have the rankings attached to their course groups. */
  rankings?: ScoreSemesterRanking[];
}

export interface ScoreHistorySnapshot extends ScoreHistoryData {
  lastUpdatedAt: string;
}

export type ScoreHistoryError = "session-expired" | "offline" | "parse-failed" | "failed";
export const scoreHistoryErrorMessages = {
  "session-expired": "error_session_expired",
  offline: "error_network_unavailable",
  "parse-failed": "score_error_parse_failed",
  failed: "score_error_load_failed",
} as const satisfies Record<ScoreHistoryError, string>;

export type ScoreHistoryResult = ScoreHistorySnapshot | { error: ScoreHistoryError };
