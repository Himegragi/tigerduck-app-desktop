import { accountCacheKey } from "../account-cache-key";
import { isAssignmentPersonalMark, type AssignmentPersonalMark, type AssignmentPersonalMarks } from "../../shared/assignment-personal-marks";
import type { LocalCache } from "../local-cache";

export interface AssignmentMarkEdit {
  mark: AssignmentPersonalMark | null;
  editedAt: string;
}

interface AssignmentMarkState {
  marks: AssignmentPersonalMarks;
  pending: Record<string, AssignmentMarkEdit>;
  revision?: number;
}

type SavedMarks = Record<string, AssignmentPersonalMarks | AssignmentMarkState>;

export const assignmentPersonalMarksPath = "assignment-marks/marks.json";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAssignmentKey(id: string) {
  return /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id));
}

function isMarks(value: unknown): value is AssignmentPersonalMarks {
  return isRecord(value) && Object.entries(value).every(([id, mark]) =>
    isAssignmentKey(id) && isAssignmentPersonalMark(mark));
}

function isMarkState(value: unknown): value is AssignmentMarkState {
  return isRecord(value) && isMarks(value.marks) && isRecord(value.pending) &&
    (value.revision === undefined || (typeof value.revision === "number" &&
      Number.isSafeInteger(value.revision) && value.revision >= 0)) &&
    Object.entries(value.pending).every(([id, edit]) => isAssignmentKey(id) && isRecord(edit) &&
      (edit.mark === null || isAssignmentPersonalMark(edit.mark)) &&
      typeof edit.editedAt === "string" && Number.isFinite(Date.parse(edit.editedAt)));
}

export function isSavedAssignmentPersonalMarks(value: unknown): value is SavedMarks {
  return isRecord(value) && Object.entries(value).every(([account, marks]) =>
    /^[a-f0-9]{64}$/.test(account) && (isMarks(marks) || isMarkState(marks)));
}

function markState(saved: SavedMarks[string] | undefined): AssignmentMarkState {
  return saved && "pending" in saved ? saved : { marks: saved ?? {}, pending: {} };
}

export class AssignmentPersonalMarkStore {
  private pendingWrite = Promise.resolve();

  constructor(private readonly cache: LocalCache<SavedMarks>) {}

  async read(studentId: string, isCurrent: () => boolean): Promise<AssignmentPersonalMarks> {
    const state = await this.readState(studentId, isCurrent);
    if (!isCurrent()) throw new Error("School session changed");
    return state.marks;
  }

  async readState(studentId: string, isCurrent: () => boolean): Promise<AssignmentMarkState> {
    await this.pendingWrite.catch(() => {});
    if (!isCurrent()) throw new Error("School session changed");
    const saved = await this.cache.read();
    if (!isCurrent()) throw new Error("School session changed");
    return markState(saved?.data[accountCacheKey(studentId)]);
  }

  set(studentId: string, id: number, mark: AssignmentPersonalMark | null, isCurrent: () => boolean): Promise<void> {
    const editedAt = new Date().toISOString();
    return this.update(studentId, (previous) => isCurrent() ? ({
      ...previous,
      marks: withMark(previous.marks, id, mark),
      pending: { ...previous.pending, [id]: { mark, editedAt } },
    }) : undefined);
  }

  update(studentId: string, next: (previous: AssignmentMarkState) => AssignmentMarkState | undefined) {
    const account = accountCacheKey(studentId);
    const write = this.cache.update((previous) => {
      const state = next(markState(previous?.[account]));
      return state && { ...previous, [account]: state };
    });
    this.pendingWrite = write;
    return write;
  }
}

export function withMark(marks: AssignmentPersonalMarks, id: string | number, mark: AssignmentPersonalMark | null) {
  const updated = { ...marks };
  if (mark === null) delete updated[Number(id)];
  else updated[Number(id)] = mark;
  return updated;
}
