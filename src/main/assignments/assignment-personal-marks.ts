import { createHash } from "node:crypto";
import { isAssignmentPersonalMark, type AssignmentPersonalMark, type AssignmentPersonalMarks } from "../../shared/assignment-personal-marks";
import type { LocalCache } from "../local-cache";

type SavedMarks = Record<string, AssignmentPersonalMarks>;

export const assignmentPersonalMarksPath = "assignment-marks/marks.json";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isSavedAssignmentPersonalMarks(value: unknown): value is SavedMarks {
  return isRecord(value) && Object.entries(value).every(([account, marks]) =>
    /^[a-f0-9]{64}$/.test(account) && isRecord(marks) &&
    Object.entries(marks).every(([id, mark]) =>
      /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id)) && isAssignmentPersonalMark(mark)));
}

function accountKey(studentId: string) {
  return createHash("sha256").update(studentId).digest("hex");
}

export class AssignmentPersonalMarkStore {
  private pendingWrite = Promise.resolve();

  constructor(private readonly cache: LocalCache<SavedMarks>) {}

  async read(studentId: string): Promise<AssignmentPersonalMarks> {
    await this.pendingWrite.catch(() => {});
    const saved = await this.cache.read();
    return saved?.data[accountKey(studentId)] ?? {};
  }

  set(studentId: string, id: number, mark: AssignmentPersonalMark | null): Promise<void> {
    const account = accountKey(studentId);
    const write = this.cache.update((previous) => {
      const marks = { ...previous?.[account] };
      if (mark === null) delete marks[id];
      else marks[id] = mark;
      return { ...previous, [account]: marks };
    });
    this.pendingWrite = write;
    return write;
  }
}
