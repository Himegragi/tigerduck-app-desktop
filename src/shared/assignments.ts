export interface Assignment {
  id: number;
  cmid: number;
  title: string;
  courseNo: string;
  courseName: string;
  dueAt: number | null;
  cutoffAt: number | null;
  submission: {
    status: "submitted" | "unsubmitted";
    submittedAt: number | null;
    extensionDueAt: number | null;
  } | null;
}

export type CourseMoodleAssignment = Pick<Assignment, "cmid" | "title" | "dueAt" | "submission">;

export interface AssignmentSnapshot {
  items: Assignment[];
  semester?: string;
  lastUpdatedAt: string | null;
}

export type AssignmentError = "unreachable" | "session-expired" | "unavailable";
export type AssignmentRefresh =
  | { snapshot: AssignmentSnapshot }
  | { error: AssignmentError; snapshot?: AssignmentSnapshot };
