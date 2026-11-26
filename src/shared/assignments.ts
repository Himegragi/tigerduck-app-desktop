export interface AssignmentAttachment {
  id: string;
  name: string;
}

export interface Assignment {
  id: number;
  cmid: number;
  title: string;
  courseNo: string;
  courseName: string;
  dueAt: number | null;
  cutoffAt: number | null;
  description?: string;
  attachments?: AssignmentAttachment[];
  submission: {
    status: "submitted" | "unsubmitted";
    submittedAt: number | null;
    extensionDueAt: number | null;
  } | null;
}

export interface AssignmentSnapshot {
  items: Assignment[];
  semester?: string;
  lastUpdatedAt: string | null;
}

export type AssignmentError = "unreachable" | "session-expired" | "unavailable";
export type AssignmentRefresh =
  | { snapshot: AssignmentSnapshot }
  | { error: AssignmentError; snapshot?: AssignmentSnapshot };
