export interface ScoreCourse {
  name: string;
  credits: number | null;
  grade: string;
}

export interface ScoreSemester {
  term: string;
  courses: ScoreCourse[];
}

export type ScoreHistoryResult = { semesters: ScoreSemester[] } | { error: "session-expired" | "failed" };
