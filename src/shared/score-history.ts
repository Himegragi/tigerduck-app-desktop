export interface ScoreCourse {
  code: string;
  name: string;
  credits: number | null;
  grade: string;
  passed: boolean;
  remark: string;
}

export interface ScoreRankingStats {
  gpa: number | null;
  classRank: number | null;
}

export interface ScoreSemester extends ScoreRankingStats {
  term: string;
  headingParts?: { year: string; season: string };
  courses: ScoreCourse[];
  cumulative?: ScoreRankingStats;
}

export function scoreSemesterHeading({ term, headingParts }: Pick<ScoreSemester, "term" | "headingParts">, template: string): string {
  if (!headingParts) return term;
  return template.replace(/%([12])\$s/g, (_, part) => part === "1" ? headingParts.year : headingParts.season);
}

export interface ScoreHistorySnapshot {
  semesters: ScoreSemester[];
  hasRankings?: boolean;
  lastUpdatedAt: string;
}

export type ScoreHistoryError = "session-expired" | "offline" | "parse-failed" | "failed";
export type ScoreHistoryResult = ScoreHistorySnapshot | { error: ScoreHistoryError };
