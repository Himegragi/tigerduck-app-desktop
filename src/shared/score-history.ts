export interface ScoreCourse {
  code: string;
  name: string;
  credits: number | null;
  grade: string;
  remark: string;
}

export interface ScoreSemester {
  term: string;
  courses: ScoreCourse[];
  gpa: number | null;
  classRank: number | null;
}

export type ScoreHistoryResult = { semesters: ScoreSemester[] } | { error: "session-expired" | "parse-failed" | "failed" };
