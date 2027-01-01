export type AssignmentPersonalMark = "archived";

export type AssignmentPersonalMarks = Partial<Record<number, AssignmentPersonalMark>>;

export function isAssignmentPersonalMark(value: unknown): value is AssignmentPersonalMark {
  return value === "archived";
}
