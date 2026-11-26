export type AssignmentPersonalMark = "locally_completed" | "archived";

export type AssignmentPersonalMarks = Partial<Record<number, AssignmentPersonalMark>>;

export function isAssignmentPersonalMark(value: unknown): value is AssignmentPersonalMark {
  return value === "locally_completed" || value === "archived";
}
