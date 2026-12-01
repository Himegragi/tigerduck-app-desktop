export interface ScoreCourse {
  code: string;
  name: string;
  credits: number | null;
  grade: string;
  passed: boolean;
  remark: string;
}

export interface ScoreSemester {
  term: string;
  courses: ScoreCourse[];
}

export type ScoreHistoryResult = { semesters: ScoreSemester[] } | { error: "session-expired" | "parse-failed" | "failed" };
